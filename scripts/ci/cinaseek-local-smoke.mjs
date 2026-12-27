// Run explicitly with tsx from packages/admin. No external accounts, external network or persistent storage.
import {
	inspectCinaSeekCatalog,
	inspectPostgresCatalog,
} from "../diagnostics/cinaseek-catalog.mjs";
import {
	localAccess,
	localPortal,
	portalSession,
	signedProvider,
} from "./cinaseek-identity-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	computeRouteDataPolicySubjectFingerprintFromRows,
	createKey,
} from "@octafuse/core";
import { createD1StorageContext } from "../../packages/core/src/storage/context.ts";
import { createSqliteD1 } from "../../packages/proxy/src/test-support/sqlite-d1.ts";
import { createProxyApp } from "../../packages/proxy/src/app.ts";
import service from "../../packages/admin/app/api/integrations/cinaseek/v1/route.ts";
import { modelFixture } from "./cinaseek-model-fixture.mjs";

const checkout = resolve(process.env.CINASEEK_CHECKOUT ?? "../../../cinaseek");
const upstream = "https://provider.invalid/v1/chat/completions";
const seek = (name) =>
	import(pathToFileURL(resolve(checkout, "packages", name + ".ts")).href);

async function localD1(t) {
	const { sqlite, binding } = createSqliteD1();
	t.after(() => sqlite.close());
	return {
		storage: createD1StorageContext(binding),
		binding,
		run: (sql, ...values) => sqlite.prepare(sql).run(...values),
	};
}

const pgBin = process.env.CINASEEK_SMOKE_PG_BIN;
test(
	(pgBin ? "PostgreSQL: " : "D1: ") +
		"CinaSeek links a workspace, streams via CinaToken and reads the gateway settlement",
	async (t) => {
		if (
			process.env.CINASEEK_SMOKE_BROWSER_ENGINE !== undefined ||
			process.env.CINASEEK_SMOKE_ELECTRON ||
			process.env.CINASEEK_SMOKE_XDG === "true"
		)
			assert.equal(
				process.env.CINASEEK_SMOKE_BROWSER,
				"true",
				"Browser and desktop tests require CINASEEK_SMOKE_BROWSER=true",
			);
		const web =
			process.env.CINASEEK_SMOKE_BROWSER === "true"
				? await (
						await import("./cinaseek-browser-fixture.mjs")
					).browserFixture(t, checkout)
				: null;
		const origin = web?.origin ?? "https://seek.example";
		const { handleTokenRequest, tokenPrincipal } = await seek(
			"workshop-backend/src/token-http",
		);
		const { chatModels, chatContext } = await seek(
			"workshop-backend/src/token-models",
		);
		const { storage, binding, run } = pgBin
			? await (
					await import("./cinaseek-postgres-fixture.mjs")
				).localPostgres(t, pgBin)
			: await localD1(t);
		const { repositories } = storage;
		const inspect = () => inspectCinaSeekCatalog(repositories);
		assert.equal((await inspect()).first_empty_stage, "active_route_models");
		const original = globalThis.fetch;
		t.after(() => {
			globalThis.fetch = original;
		});
		globalThis.fetch = async () => {
			throw new Error("Network disabled for local identity tests");
		};
		const cinaAuth =
			process.env.CINASEEK_SMOKE_CINAAUTH === "true"
				? await (
						await import("./cinaseek-cinaauth-fixture.mjs")
					).cinaAuthFixture(t)
				: null;
		const primary = cinaAuth
			? await cinaAuth.signIn("qa@example.invalid")
			: signedProvider("portal-user");
		const otherEmail = "other-portal@example.invalid";
		const secondary = cinaAuth
			? await cinaAuth.signIn(otherEmail)
			: signedProvider("other-portal-user", otherEmail);
		assert.notEqual(primary.subject, secondary.subject);
		const userId = crypto.randomUUID();
		await run(
			"INSERT INTO users(id,email,external_system,external_user_id,budget_max) VALUES(?,?,'cinaauth',?,10)",
			userId,
			"qa@example.invalid",
			primary.subject,
		);
		await run(
			"INSERT INTO providers(id,name,api_key,endpoints) VALUES(?,?,?,?)",
			"fixture",
			"Fixture",
			"test-upstream",
			JSON.stringify({ openai: { endpoints: { chat: upstream } } }),
		);
		await run(
			"INSERT INTO models(id,display_name,input_modalities,output_modalities,context_window,max_tokens,pricing_profile) VALUES(?,?,?,?,?,?,?)",
			"text",
			"Text",
			'["text"]',
			'["text"]',
			16384,
			2048,
			JSON.stringify({
				tiers: [{ upto: null, input_price: 1, output_price: 2 }],
			}),
		);
		await run(
			"INSERT INTO model_routes(id,model_id,provider_id,provider_model_name,upstream_protocol,upstream_operation,adapter) VALUES('r','text','fixture','text','openai','chat','passthrough')",
		);
		await run(
			"INSERT INTO model_endpoints(id,model_id,provider_id,provider_slug,tag,endpoint_class,pricing,status,verified_at,expires_at,verified_by,evidence_url) VALUES('e','text','fixture','fixture','standard','standard',?,'verified','2026-01-01T00:00:00Z','2099-01-01T00:00:00Z','fixture','https://provider.invalid/evidence')",
			JSON.stringify({
				currency: "USD",
				prompt: "0.000001",
				completion: "0.000002",
			}),
		);
		await run(
			"UPDATE model_endpoints SET region='us',tag='fixture/standard',context_length=16384,max_completion_tokens=2048,max_prompt_tokens=14336,supports_implicit_caching=FALSE,supports_voice_cloning=FALSE,supports_tool_choice=? WHERE id='e'",
			JSON.stringify({
				auto: true,
				function: false,
				none: true,
				required: false,
			}),
		);
		await run(
			"INSERT INTO route_pools (id,model_id,name) VALUES('pool','text','Fixture')",
		);
		await run(
			"INSERT INTO model_surfaces(id,model_id,request_protocol,request_operation,route_pool_id) VALUES('surface','text','openai','chat','pool')",
		);
		await run(
			"UPDATE model_routes SET route_pool_id='pool', routing_metadata=? WHERE id='r'",
			JSON.stringify({
				supported_parameters: [],
				quantization: null,
				endpoint_slug: "fixture/standard",
				endpoint_class: "standard",
				region: "us",
			}),
		);
		assert.equal((await inspect()).first_empty_stage, "public_models");
		const [route] =
			await repositories.modelRouting.getModelRoutesByModelId("text");
		const provider = await repositories.providers.getProviderById("fixture");
		await run(
			"INSERT INTO model_endpoint_routes(endpoint_id,route_target_id,subject_fingerprint) VALUES('e','r',?)",
			await computeRouteDataPolicySubjectFingerprintFromRows(route, provider),
		);

		const ready = await inspect();
		assert.equal(ready.first_empty_stage, null);
		assert.equal(ready.counts.candidate_models, 1);
		if (pgBin)
			assert.deepEqual(
				await inspectPostgresCatalog(process.env.DATABASE_URL),
				ready,
			);
		await run("UPDATE model_surfaces SET status='disabled' WHERE id='surface'");
		assert.equal((await inspect()).first_empty_stage, "openai_chat_models");
		await run("UPDATE model_surfaces SET status='active' WHERE id='surface'");
		const access = localAccess();
		const assertion = access.issue();
		const firstDelta = Promise.withResolvers();
		let calls = 0;
		globalThis.fetch = async (input, init) => {
			const request = new Request(input, init);
			if (request.url === access.certificates && request.method === "GET")
				return access.keys();
			assert.equal(request.url, upstream);
			assert.equal(
				request.headers.get("authorization"),
				"Bearer test-upstream",
			);
			assert.equal((await request.json()).model, "text");
			calls++;
			const frames = [
				{
					choices: [
						{
							index: 0,
							delta: { role: "assistant", content: "Hel" },
							finish_reason: null,
						},
					],
				},
				{
					choices: [
						{ index: 0, delta: { content: "lo" }, finish_reason: null },
					],
				},
				{ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
				{
					choices: [],
					usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
				},
			].map(
				(v) =>
					"data: " +
					JSON.stringify({
						id: "chatcmpl-test",
						object: "chat.completion.chunk",
						model: "text",
						...v,
					}) +
					"\n\n",
			);
			// Hold back the rest of the reply and usage until Pi has actually
			// emitted the first delta. A buffered response must fail this test.
			const encoder = new TextEncoder();
			const stream = new ReadableStream({
				async start(controller) {
					controller.enqueue(encoder.encode(frames[0]));
					const timeout = setTimeout(
						() =>
							firstDelta.reject(
								new Error("Timed out waiting for the first text delta"),
							),
						10_000,
					);
					try {
						assert.equal(await firstDelta.promise, "Hel");
						controller.enqueue(
							encoder.encode(frames.slice(1).join("") + "data: [DONE]\n\n"),
						);
						controller.close();
					} finally {
						clearTimeout(timeout);
					}
				},
			});
			return new Response(stream, {
				headers: { "content-type": "text/event-stream" },
			});
		};
		const env = {
			DB: binding,
			SHARED_KEY_ENCRYPTION_SECRET: crypto.randomUUID(),
			CINASEEK_ORIGIN: origin,
			CINASEEK_SERVICE_SECRET: crypto.randomUUID(),
			CINASEEK_INFERENCE_SECRET: crypto.randomUUID(),
			CINASEEK_CHAT_ENABLED: "true",
		};
		const pending = [];
		if (pgBin) {
			for (const [name, value] of Object.entries(env)) {
				if (typeof value === "string") process.env[name] = value;
			}
		}
		const app = pgBin
			? (
					await import("../../packages/proxy/src/runtime/node.ts")
				).createNodeApp()
			: createProxyApp(async () => storage);
		const { default: router } = await seek("router/src/index");
		const { readCatalog } = await seek(
			"workshop-frontend/src/features/cinatoken/catalog",
		);
		const catalogRequest = (req) =>
			router.fetch(req, {
				CINATOKEN_CATALOG_ORIGIN: origin,
				CINATOKEN_STAGING: "true",
				CINATOKEN_CATALOG: {
					fetch: (url, init) => {
						assert.equal(url, "https://cinatoken-proxy.invalid/catalog/models");
						return app.fetch(new Request(url, init), pgBin ? {} : env);
					},
				},
			});
		const catalog = await catalogRequest(
			new Request(origin + "/token-catalog/v1/models"),
		);
		assert.equal(catalog.status, 200);
		assert.deepEqual(
			readCatalog(await catalog.json()).models.map((m) => m.id),
			["text"],
		);
		const dispatch = (req) =>
			app.fetch(req, pgBin ? {} : env, { waitUntil: (p) => pending.push(p) });
		let replay;
		const backend = {
			PUBLIC_BASE_URL: origin,
			CINATOKEN_STAGING: "true",
			CF_ACCESS_AUD: access.audience,
			CF_ACCESS_ISS: access.issuer,
			CINASEEK_SERVICE_SECRET: env.CINASEEK_SERVICE_SECRET,
			CINASEEK_INFERENCE_SECRET: env.CINASEEK_INFERENCE_SECRET,
			CINATOKEN_ADMIN: {
				fetch: (req) => {
					assert.equal(
						new URL(req.url).origin,
						"https://cinatoken-admin.invalid",
					);
					return service.POST(pgBin ? req : Object.assign(req, { env }));
				},
			},
			CINATOKEN_PROXY: {
				fetch: async (req) => {
					assert.equal(
						new URL(req.url).origin,
						"https://cinatoken-proxy.invalid",
					);
					if (req.method !== "POST" || replay) return dispatch(req);
					replay = req.clone();
					const twin = req.clone();
					const responses = await Promise.all([dispatch(req), dispatch(twin)]);
					assert.deepEqual(responses.map((r) => r.status).sort(), [200, 401]);
					return responses.find((r) => r.ok);
				},
			},
		};
		const claims = access.identity;
		const secondIdentity = {
			sub: "other-user",
			email: "other@example.invalid",
		};
		const other = access.issue(secondIdentity);
		const signedRequest = (action, data, jwt = assertion, csrf = "") =>
			handleTokenRequest(
				new Request(origin + "/api/token/v1/" + action, {
					method: data ? "POST" : "GET",
					body: data && JSON.stringify(data),
					headers: {
						origin,
						"cf-access-jwt-assertion": jwt,
						"content-type": "application/json",
						"x-cinatoken-csrf": csrf,
					},
				}),
				backend,
				async () => 200,
			);
		for (const jwt of [
			"",
			access.issue({ aud: "wrong" }),
			access.issue({ iss: "https://other.example.invalid" }),
			access.issue({ exp: 1 }),
			access.issue({ type: "service" }),
			localAccess().issue(),
		]) {
			assert.equal((await signedRequest("status", undefined, jwt)).status, 401);
		}
		t.diagnostic(
			"Access verifier rejected missing, foreign, expired and non-user assertions",
		);
		const principalFor = (identity) =>
			tokenPrincipal(
				origin,
				{ issuer: backend.CF_ACCESS_ISS, audience: access.audience },
				{ email: identity.email, subject: identity.sub },
			);
		const principal = await principalFor(claims);
		const session = { principal, expiresAt: Date.now() + 240_000 };
		const secondSession = {
			...session,
			principal: await principalFor(secondIdentity),
		};
		let csrf = "";
		async function account(action, data) {
			const res = await signedRequest(action, data, assertion, csrf);
			assert.equal(res.status, 200, action);
			return res.json();
		}
		csrf = (await account("status")).csrf;
		const { transaction: id } = await account("start", {});
		const identity = localPortal(env, primary);
		const portal = await portalSession(identity, id);
		const { workspaceId } = await (
			await portal.pairing("?transaction=" + id)
		).json();
		const { key_id: keyId } = await createKey(repositories, {
			user_id: userId,
			workspace_id: workspaceId,
			limit_micros: 100000,
			name: "QA Key",
		});
		const createdKey = await repositories.apiKeys.getApiKeyByIdInWorkspace(
			keyId,
			workspaceId,
		);
		assert.equal(createdKey?.limit_micros, 100000);
		const headers = {
			"content-type": "application/json",
			"X-CinaToken-Expected-User-Id": userId,
			"X-CinaToken-Workspace": encodeURIComponent(workspaceId),
		};
		const approve = (overrides = {}) =>
			portal.pairing("", {
				method: "POST",
				headers: { ...headers, ...overrides },
				body: JSON.stringify({ action: "approve", id, chat: true, keyId }),
			});
		assert.equal(
			(await approve({ origin: "https://other.example.invalid" })).status,
			403,
		);
		assert.equal(
			(await approve({ "X-CinaToken-Expected-User-Id": crypto.randomUUID() }))
				.status,
			409,
		);
		assert.equal(
			(await approve({ "X-CinaToken-Workspace": crypto.randomUUID() })).status,
			409,
		);
		assert.equal(portal.userId, userId);
		const secondPortal = await portalSession(localPortal(env, secondary), id);
		assert.notEqual(secondPortal.userId, userId);
		const secondWorkspace = (await (await secondPortal.pairing("")).json())
			.workspaceId;
		assert.ok(secondWorkspace && secondWorkspace !== workspaceId);
		const secondAction = (action) =>
			secondPortal.pairing("", {
				method: "POST",
				headers: {
					...headers,
					"X-CinaToken-Expected-User-Id": encodeURIComponent(
						secondPortal.userId,
					),
					"X-CinaToken-Workspace": encodeURIComponent(secondWorkspace),
				},
				body: JSON.stringify({
					id,
					action,
					...(action === "approve" && { chat: true, keyId }),
				}),
			});
		const wrongKey = await secondAction("approve");
		assert.equal(wrongKey.status, 409);
		assert.equal((await wrongKey.json()).error, "key_unavailable");
		const approval = await approve();
		assert.equal(approval.status, 200);
		await account("complete", {
			id,
			confirmation: (await approval.json()).confirmation,
		});
		assert.equal((await account("status")).chat, true);
		const otherState = await (
			await signedRequest("status", undefined, other)
		).json();
		assert.equal(otherState.status, "unlinked");
		assert.equal(
			(await signedRequest("disconnect", { id }, other, csrf)).status,
			403,
		);
		assert.equal(
			(await signedRequest("usage", { id }, other, otherState.csrf)).status,
			409,
		);
		assert.equal(
			(await signedRequest("disconnect", { id }, other, otherState.csrf))
				.status,
			409,
		);
		assert.equal((await account("status")).chat, true);
		const list = () => chatModels(backend, session, Promise.resolve([]));
		const [model] = await list();
		assert.ok(model?.id.endsWith(":text"));
		const selected = await chatContext(
			backend,
			session,
			model.id,
			async () => ({
				profile: {},
			}),
		);
		const send = await modelFixture(
			t,
			checkout,
			backend,
			selected.aiModel,
			firstDelta.resolve,
		);
		const turn = await send();
		assert.equal(turn.status, 200);
		assert.equal(turn.stop, "stop");
		assert.equal(turn.text, "Hello");
		assert.equal(turn.input, 10);
		assert.equal(turn.output, 2);
		assert.equal(turn.total, 12);
		assert.match(turn.generation, /^gen-/);
		while (pending.length) await Promise.all(pending.splice(0));
		assert.equal((await app.fetch(replay, pgBin ? {} : env)).status, 401);
		const operation = turn.generation.slice(4);
		const receipt = await account("receipt", { id, operation });
		assert.equal(receipt.amount, "0.000014");
		const { logs } = await account("usage", { id });
		assert.equal(logs.length, 1);
		assert.equal(logs[0].amount, receipt.amount);
		assert.equal(logs[0].id, turn.generation);
		assert.equal(logs[0].totalTokens, turn.total);
		assert.equal(
			(
				await signedRequest(
					"receipt",
					{ id, operation },
					other,
					otherState.csrf,
				)
			).status,
			409,
		);
		assert.deepEqual(
			(await (await secondPortal.pairing("")).json()).grants,
			[],
		);
		assert.equal((await secondAction("revoke")).status, 409);
		await secondPortal.logout();
		const after = await account("status");
		assert.equal(after.status, "active");
		assert.equal(after.spent, receipt.amount);
		assert.equal(after.remaining, "9.999986");
		const verifyRejected = async (status) => {
			const failure = await send();
			assert.equal(failure.status, status);
			assert.equal(failure.stop, "error");
			assert.equal(failure.text, "");
			assert.equal(failure.generation, undefined);
			assert.equal(calls, 1);
		};
		// Reuse the already selected route. Changes to the balance and key cap
		// must take effect even if the user has not refreshed the model list.
		await run("UPDATE users SET budget_max=0 WHERE id=?", userId);
		await verifyRejected(402);
		await run("UPDATE users SET budget_max=10 WHERE id=?", userId);
		await run("UPDATE api_keys SET limit_micros=14 WHERE id=?", keyId);
		await verifyRejected(402);
		await run("UPDATE api_keys SET limit_micros=100000 WHERE id=?", keyId);
		while (pending.length) await Promise.all(pending.splice(0));
		assert.equal((await account("status")).remaining, after.remaining);
		const history = (await account("usage", { id })).logs;
		assert.equal(history.length, 3);
		assert.deepEqual(
			history.filter((row) => row.status === "success"),
			logs,
		);
		for (const rejected of history.filter((row) => row.status !== "success")) {
			assert.equal(rejected.status, "error");
			assert.equal(rejected.totalTokens, 0);
			assert.equal(rejected.amount, "0.000000");
		}
		t.diagnostic(
			"Rejected an exhausted balance and key cap without dispatch or additional charges",
		);
		await run("UPDATE api_keys SET status='disabled' WHERE id=?", keyId);
		assert.equal((await account("status")).keyUnavailable, true);
		assert.deepEqual(await list(), []);
		await verifyRejected(401);
		await run("UPDATE api_keys SET status='active' WHERE id=?", keyId);
		assert.equal((await list()).length, 1);
		await account("disconnect", { id });
		await portal.logout();
		t.diagnostic(
			"Verified OIDC sign-in, portal identity and workspace checks, account isolation and logout",
		);
		assert.deepEqual(await list(), []);
		await verifyRejected(401);
		t.diagnostic(
			"Verified CinaSeek Pi streaming in workerd, matched usage and receipt, and rejected stale routes without retries",
		);

		if (web)
			await web.verify({
				catalogRequest,
				keyId,
				linked: () => account("status"),
				handoff: (req) =>
					service.GET(pgBin ? req : Object.assign(req, { env })),
				models: list,
				otherModels: () =>
					chatModels(backend, secondSession, Promise.resolve([])),
				newSeekSession: (differentAccount = false) => {
					const jwt = access.issue({
						...(differentAccount && secondIdentity),
						jti: crypto.randomUUID(),
					});
					return (req) => {
						req.headers.set("cf-access-jwt-assertion", jwt);
						return handleTokenRequest(req, backend, async () => 200);
					};
				},
				identity,
			});
		assert.equal(calls, 1);
		if (cinaAuth) {
			primary.verify();
			secondary.verify();
			t.diagnostic(
				"CinaAuth client registration, consent, ES256 tokens and two isolated profiles passed",
			);
		}
	},
);

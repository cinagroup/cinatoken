import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild";
import {
	convertV4MiniflareOptions,
	Miniflare,
	Response as WorkerResponse,
} from "miniflare";

// The real model handle imports cloudflare:workers. Exercise it in workerd with
// the already resolved in-memory chat route and only a local gateway binding.
const turn = `
	import { getModel } from "./src/ai-models.ts";

	export default {
		async fetch(request, env) {
			if (request.headers.get("authorization") !== env.TEST_AUTH)
				return new Response(null, {status: 404});
			const {config, token} = await request.json();
			const model = getModel(env, config, {type: "user", id: "qa", name: "QA"}, {
				token, metadata: {source: "chat"},
			});
			const events = model.stream(model.model, {
				messages: [{role: "user", content: "test", timestamp: 1}],
			});
			let text = "";
			for await (const event of events) {
				if (event.type !== "text_delta") continue;
				if (!text) {
					await env.TEST_FIRST_DELTA.fetch("https://test.invalid/", {
						method: "POST", body: event.delta,
					});
				}
				text += event.delta;
			}
			const result = await events.result();
			return Response.json({
				text,
				stop: result.stopReason,
				input: result.usage.input,
				output: result.usage.output,
				total: result.usage.totalTokens,
				generation: model.lastResponse?.tokenGenerationId,
			});
		},
	};
`;

export async function modelFixture(t, checkout, backend, route, onFirstDelta) {
	const root = resolve(checkout, "packages/workshop-backend");
	const require = createRequire(resolve(root, "package.json"));
	const validateRpc = require("capnweb-validate/esbuild");
	const { outputFiles } = await build({
		absWorkingDir: root,
		stdin: { contents: turn, resolveDir: root },
		bundle: true,
		write: false,
		platform: "neutral",
		target: "es2022",
		format: "esm",
		mainFields: ["module", "main"],
		conditions: ["workerd", "worker", "browser"],
		external: ["cloudflare:*", "node:*"],
		loader: { ".txt": "text" },
		plugins: [
			validateRpc({ tsconfig: resolve(root, "tsconfig.json") }),
			{
				name: "binding-text",
				setup(b) {
					// Keep .txt symlinks to .d.ts files as text, like Wrangler.
					b.onResolve({ filter: /\.txt$/ }, (args) => ({
						path: resolve(args.resolveDir, args.path),
					}));
				},
			},
		],
	});
	const auth = crypto.randomUUID();
	let requests = 0;
	let status;
	let unexpected = 0;
	const block = () => {
		unexpected++;
		return new WorkerResponse(null, { status: 403 });
	};
	const worker = new Miniflare(
		convertV4MiniflareOptions({
			modules: true,
			script: outputFiles[0].text,
			compatibilityDate: "2026-09-04",
			compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
			bindings: {
				TEST_AUTH: auth,
				PUBLIC_BASE_URL: backend.PUBLIC_BASE_URL,
				CINATOKEN_STAGING: "true",
				CINASEEK_SERVICE_SECRET: backend.CINASEEK_SERVICE_SECRET,
				CINASEEK_INFERENCE_SECRET: backend.CINASEEK_INFERENCE_SECRET,
			},
			outboundService: block,
			serviceBindings: {
				TEST_FIRST_DELTA: async (req) => {
					onFirstDelta(await req.text());
					return new WorkerResponse(null, { status: 204 });
				},
				CINATOKEN_ADMIN: block,
				CINATOKEN_PROXY: async (req) => {
					requests++;
					assert.equal(req.method, "POST");
					assert.equal(
						req.url,
						"https://cinatoken-proxy.invalid/v1/chat/completions",
					);
					const response = await backend.CINATOKEN_PROXY.fetch(
						new Request(req.url, {
							method: req.method,
							headers: [...req.headers],
							body: await req.text(),
						}),
					);
					status = response.status;
					return new WorkerResponse(response.body, {
						status: response.status,
						headers: [...response.headers],
					});
				},
			},
		}),
	);
	t.after(() => worker.dispose());
	return async () => {
		const before = requests;
		status = undefined;
		const response = await worker.dispatchFetch("https://seek.example/turn", {
			method: "POST",
			headers: { authorization: auth },
			body: JSON.stringify(route),
		});
		assert.equal(response.status, 200);
		const result = await response.json();
		assert.equal(requests - before, 1, "one gateway dispatch per turn");
		assert.equal(unexpected, 0, "no fallback or external fetch");
		return { ...result, status };
	};
}

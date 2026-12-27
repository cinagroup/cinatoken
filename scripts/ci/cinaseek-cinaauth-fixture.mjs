// Optional cross-check against the sibling CinaAuth checkout. No worker configuration,
// credentials or persistent databases are needed. All requests stay in this process.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const issuer = "https://identity.example.invalid";
const accounts = "https://accounts.example.invalid";
const site = "https://token.seek.example";
const callback = site + "/api/auth/cinaauth/callback";

export async function cinaAuthFixture(t) {
	const root = resolve(
		import.meta.dirname,
		"../../../cinaauth/workers/auth-api",
	);
	const worker = createRequire(join(root, "package.json"));
	const load = (name) => import(pathToFileURL(worker.resolve(name)).href);
	const { ADMIN_OIDC_CLIENT_SECRET_PREFIX } = await load(
		"@cinaauth/auth-web-contract",
	);
	const { CinaAuth } = await load("cinaauth");
	const { getMigrations } = await load("cinaauth/db/migration");
	const { createAuthPlugins } = await load("./src/plugins.ts");
	const { CINATOKEN_OIDC_CLIENT_ID: client, ensureCinatokenOidcClient } =
		await load("./src/cinatoken-oidc-client.ts");
	const plugins = createAuthPlugins({
		CINAAUTH_URL: issuer,
		CINAAUTH_ACCOUNT_ORIGIN: accounts,
		CINAAUTH_ADMIN_ORIGIN: "https://admin.example.invalid",
		CINAAUTH_PASSKEY_RP_ID: "example.invalid",
		CINAAUTH_CINATOKEN_ORIGIN: site,
		CINAAUTH_CINATOKEN_CLIENT_ID: client,
	}).filter((plugin) => ["jwt", "oauth-provider"].includes(plugin.id));
	assert.equal(plugins.length, 2);
	const database = new DatabaseSync(":memory:");
	t.after(() => database.close());
	const options = {
		database,
		plugins,
		baseURL: issuer,
		secret: crypto.randomUUID() + crypto.randomUUID(),
		emailAndPassword: { enabled: true },
		telemetry: { enabled: false },
		trustedOrigins: [accounts],
		logger: { disabled: true },
	};
	await (await getMigrations(options)).runMigrations();
	const auth = CinaAuth(options);
	const clientSecret =
		ADMIN_OIDC_CLIENT_SECRET_PREFIX + crypto.randomUUID() + crypto.randomUUID();
	await ensureCinatokenOidcClient(
		{
			async query(sql, values) {
				const params = values.map((value, i) => [
					"$" + (i + 1),
					value instanceof Date
						? value.toISOString()
						: typeof value === "boolean"
							? Number(value)
							: value,
				]);
				database.prepare(sql).run(Object.fromEntries(params));
			},
		},
		clientSecret,
		site,
	);

	const post = async (path, data, cookie = "") => {
		const response = await auth.handler(
			new Request(issuer + "/api/auth/" + path, {
				method: "POST",
				headers: {
					origin: accounts,
					"content-type": "application/json",
					cookie,
				},
				body: JSON.stringify(data),
			}),
		);
		assert.equal(response.status, 200, "CinaAuth " + path);
		return response;
	};
	async function signIn(email) {
		const password = crypto.randomUUID();
		const signup = await post("sign-up/email", {
			email,
			password,
			name: "CinaSeek QA",
		});
		const subject = (await signup.json()).user.id;
		// The isolated test has no mailbox or outbound email delivery.
		await (
			await auth.$context
		).adapter.update({
			model: "user",
			where: [{ field: "id", value: subject }],
			update: { emailVerified: true },
		});
		const signin = await post("sign-in/email", { email, password });
		const cookie = signin.headers
			.getSetCookie()
			.map((c) => c.split(";")[0])
			.join("; ");
		assert.ok(cookie);
		assert.ok((await signin.json()).user.id === subject);
		let approvals = 0;
		let exchanges = 0;
		let profiles = 0;
		return {
			subject,
			client,
			clientSecret,
			accounts,
			verify() {
				assert.ok(approvals > 0 && exchanges > 0);
				assert.equal(profiles, exchanges);
			},
			async fetch(request) {
				const url = new URL(request.url);
				assert.equal(url.origin, issuer);
				assert.ok(
					[
						"/.well-known/openid-configuration",
						"/api/auth/oauth2/token",
						"/api/auth/jwks",
						"/api/auth/oauth2/userinfo",
					].includes(url.pathname),
				);
				const response = await auth.handler(request);
				assert.equal(response.status, 200, "CinaAuth " + url.pathname);
				if (url.pathname === "/api/auth/oauth2/token") {
					const { id_token } = await response.clone().json();
					const header = JSON.parse(
						Buffer.from(id_token.split(".")[0], "base64url").toString(),
					);
					assert.equal(header.alg, "ES256");
					exchanges++;
				}
				if (url.pathname === "/api/auth/oauth2/userinfo") {
					const info = await response.clone().json();
					assert.ok(info.sub === subject && info.email === email);
					profiles++;
				}
				return response;
			},
			async authorize(request) {
				const url = new URL(request.url);
				assert.equal(
					url.origin + url.pathname,
					issuer + "/api/auth/oauth2/authorize",
				);
				assert.equal(url.searchParams.get("client_id"), client);
				assert.equal(url.searchParams.get("redirect_uri"), callback);
				assert.equal(url.searchParams.get("resource"), site);
				assert.equal(url.searchParams.get("scope"), "openid profile email");
				assert.ok(
					url.searchParams.get("state") && url.searchParams.get("nonce"),
				);
				assert.equal(url.searchParams.get("code_challenge_method"), "S256");
				const response = await auth.handler(
					new Request(url, { headers: { cookie } }),
				);
				assert.equal(response.status, 302);
				let target = new URL(response.headers.get("location"));
				if (target.origin + target.pathname === accounts + "/oauth/consent") {
					const consent = await post(
						"oauth2/consent",
						{
							accept: true,
							oauth_query: target.search.slice(1),
						},
						cookie,
					);
					const data = await consent.json();
					assert.equal(data.redirect, true);
					target = new URL(data.url);
					approvals++;
				}
				assert.ok(approvals > 0, "CinaAuth consent was not requested");
				assert.equal(target.origin + target.pathname, callback);
				assert.ok(target.searchParams.has("code"));
				assert.ok(
					target.searchParams.get("state") === url.searchParams.get("state"),
				);
				return Response.redirect(target, 302);
			},
		};
	}
	return { signIn };
}

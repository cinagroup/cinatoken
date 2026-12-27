// Local issuers only. Production JWT verification, OIDC login, callback and portal session handlers run unchanged.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { NextRequest } from "next/server.js";
import login from "../../packages/admin/app/api/auth/cinaauth/login/route.ts";
import callback from "../../packages/admin/app/api/auth/cinaauth/callback/route.ts";
import check from "../../packages/admin/app/api/auth/check/route.ts";
import user from "../../packages/admin/app/api/user/[...path]/route.ts";

const site = "https://token.seek.example";
const issuer = "https://identity.example.invalid";
const client = "cinatoken-smoke";
const redirect = site + "/api/auth/cinaauth/callback";

function signer() {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", {
		modulusLength: 2048,
	});
	const key = {
		...publicKey.export({ format: "jwk" }),
		kid: crypto.randomUUID(),
		alg: "RS256",
		use: "sig",
	};
	const encode = (data) =>
		Buffer.from(JSON.stringify(data)).toString("base64url");
	return {
		keys: () => Response.json({ keys: [key] }),
		issue(claims) {
			const now = Math.floor(Date.now() / 1000);
			const body =
				encode({ alg: key.alg, kid: key.kid }) +
				"." +
				encode({ iat: now, exp: now + 300, ...claims });
			return (
				body +
				"." +
				sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")
			);
		},
	};
}

export function localAccess() {
	const signing = signer();
	const issuer = "https://example.cloudflareaccess.com";
	const audience = "aud";
	const identity = {
		sub: "seek-user",
		email: "seek@example.invalid",
		type: "app",
	};
	return {
		issuer,
		audience,
		identity,
		certificates: issuer + "/cdn-cgi/access/certs",
		keys: signing.keys,
		issue: (claims = {}) =>
			signing.issue({ iss: issuer, aud: audience, ...identity, ...claims }),
	};
}

// The fixture never calls a network identity provider. Its sole public-facing action is the test browser redirect.
export function signedProvider(subject, email = "qa@example.invalid") {
	const signing = signer();
	const codes = new Map();
	const tokens = new Set();
	const clientSecret = crypto.randomUUID();
	const auth = async (request) => {
		const url = new URL(request.url);
		assert.equal(url.origin, issuer);
		if (url.pathname === "/.well-known/openid-configuration")
			return Response.json({
				issuer,
				authorization_endpoint: issuer + "/authorize",
				token_endpoint: issuer + "/token",
				jwks_uri: issuer + "/jwks",
				token_endpoint_auth_methods_supported: ["client_secret_basic"],
				id_token_signing_alg_values_supported: ["RS256"],
			});
		if (url.pathname === "/jwks") return signing.keys();
		if (url.pathname === "/token") {
			const params = new URLSearchParams(await request.text());
			const code = params.get("code");
			const transaction = codes.get(code);
			assert.ok(transaction && codes.delete(code));
			assert.equal(request.method, "POST");
			const basic = request.headers.get("authorization");
			assert.ok(basic?.startsWith("Basic "));
			const [identifier, secret] = Buffer.from(basic.slice(6), "base64")
				.toString()
				.split(":")
				.map(decodeURIComponent);
			assert.ok(identifier === client && secret === clientSecret);
			assert.equal(params.get("grant_type"), "authorization_code");
			assert.equal(params.get("redirect_uri"), redirect);
			assert.equal(params.get("resource"), site);
			const challenge = createHash("sha256")
				.update(params.get("code_verifier"))
				.digest("base64url");
			assert.equal(challenge, transaction.challenge);
			const token = crypto.randomUUID();
			tokens.add("Bearer " + token);
			return Response.json({
				token_type: "Bearer",
				access_token: token,
				expires_in: 300,
				id_token: signing.issue({
					iss: issuer,
					aud: client,
					sub: subject,
					nonce: transaction.nonce,
				}),
			});
		}
		assert.equal(url.pathname, "/api/auth/oauth2/userinfo");
		assert.ok(tokens.delete(request.headers.get("authorization")));
		return Response.json({ sub: subject, email });
	};
	return {
		subject,
		client,
		clientSecret,
		fetch: auth,
		authorize(input) {
			const url = new URL(input.url);
			const params = url.searchParams;
			assert.equal(url.pathname, "/authorize");
			assert.equal(params.get("client_id"), client);
			assert.equal(params.get("redirect_uri"), redirect);
			assert.equal(params.get("code_challenge_method"), "S256");
			const nonce = params.get("nonce");
			const challenge = params.get("code_challenge");
			const state = params.get("state");
			assert.ok(challenge && nonce && state);
			const code = crypto.randomUUID();
			codes.set(code, { nonce, challenge });
			return Response.redirect(
				redirect + "?" + new URLSearchParams({ state, code }),
				302,
			);
		},
	};
}

export function localPortal(env, provider) {
	let completed = 0;
	let failure;
	const runtime = {
		...env,
		CINAAUTH_ISSUER: issuer,
		CINAAUTH_ACCOUNT_ORIGIN: provider.accounts ?? issuer,
		CINATOKEN_APP_ORIGIN: site,
		CINATOKEN_OIDC_CLIENT_ID: provider.client,
		CINATOKEN_OIDC_CLIENT_SECRET: provider.clientSecret,
		CINATOKEN_OIDC_BRIDGE_SECRET: crypto.randomUUID(),
		CINATOKEN_OIDC_TRANSACTION_SECRET: crypto.randomUUID(),
		CINAAUTH_AUTH_SERVICE: {
			fetch: async (req) => {
				try {
					return await provider.fetch(req);
				} catch (e) {
					failure = e;
					throw e;
				}
			},
		},
	};
	return {
		issuer,
		completed: () => completed,
		async request(input) {
			const url = new URL(input.url);
			if (url.origin === issuer) {
				return provider.authorize(input);
			}
			assert.equal(url.origin, site);
			const request = Object.assign(new NextRequest(input), { env: runtime });
			if (url.pathname === "/api/auth/check") return check.GET(request);
			if (url.pathname === "/api/auth/cinaauth/login") {
				assert.equal(url.searchParams.get("intent"), "portal");
				assert.match(
					url.searchParams.get("callbackURL"),
					/^\/account\?seek=[\da-f-]{36}$/,
				);
				return login.GET(request);
			}
			if (url.pathname === "/api/auth/cinaauth/callback") {
				const result = await callback.GET(request);
				if (failure) throw failure;
				if (
					result.headers
						.getSetCookie()
						.some((value) => value.startsWith("cinatoken_session="))
				)
					completed++;
				return result;
			}
			assert.ok(url.pathname.startsWith("/api/user/"));
			return user[request.method](request);
		},
	};
}

// Follow the same OIDC redirects without requiring a browser installation for the CLI smoke.
export async function portalSession(identity, transaction) {
	const path = "/account?seek=" + transaction;
	const query = new URLSearchParams({ intent: "portal", callbackURL: path });
	const start = await identity.request(
		new Request(site + "/api/auth/cinaauth/login?" + query),
	);
	assert.equal(start.status, 302);
	const stateCookie = start.headers.getSetCookie()[0].split(";")[0];
	const authorization = await identity.request(
		new Request(start.headers.get("location")),
	);
	assert.equal(authorization.status, 302);
	const callbackUrl = authorization.headers.get("location");
	const request = () =>
		new Request(callbackUrl, { headers: { cookie: stateCookie } });
	const callback = await identity.request(request());
	assert.equal(callback.status, 302);
	assert.equal(callback.headers.get("location"), site + path);
	const cookie = callback.headers
		.getSetCookie()
		.find((c) => c.startsWith("cinatoken_session="))
		?.split(";")[0];
	assert.ok(cookie);
	const send = (resource, init = {}) =>
		identity.request(
			new Request(site + resource, {
				...init,
				headers: { origin: site, cookie, ...init.headers },
			}),
		);
	const me = await send("/api/user/me");
	assert.equal(me.status, 200);
	const {
		data: { userId },
	} = await me.json();
	assert.ok(userId);
	return {
		userId,
		pairing: (suffix, init) => send("/api/user/cinaseek" + suffix, init),
		async logout() {
			assert.equal(
				(await send("/api/user/auth/logout", { method: "POST" })).status,
				200,
			);
			assert.equal((await send("/api/user/me")).status, 401);
			assert.equal((await send("/api/user/cinaseek")).status, 401);
		},
	};
}

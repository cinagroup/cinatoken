import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as oauth from "oauth4webapi";
import {
	createCinaAuthAuthorizationUrl,
	getCinaAuthOidcFailureDetails,
} from "./oidc-client";

describe("CinaAuth callback diagnostics", () => {
	it("retains only a nested SQLSTATE without SQL, identity or credentials", () => {
		const cause = Object.assign(new Error("private SQL and credentials"), {
			code: "42501",
			detail: "private email and token",
		});
		assert.deepEqual(
			getCinaAuthOidcFailureDetails(new Error("private query", { cause })),
			{ category: "database", code: "42501", status: null }
		);
	});

	it("rejects arbitrary codes and terminates cyclic causes", () => {
		const error = Object.assign(new Error("private"), {
			code: "private-token",
			cause: undefined as unknown,
		});
		error.cause = error;
		assert.deepEqual(getCinaAuthOidcFailureDetails(error), {
			category: "runtime", code: "Error", status: null,
		});
	});
});

describe("CinaAuth authorization request", () => {
	it("uses exact redirect, resource, S256 PKCE, state, nonce, and scopes", async () => {
		const codeVerifier = oauth.generateRandomCodeVerifier();
		const url = await createCinaAuthAuthorizationUrl(
			{
				issuer: "https://auth.cinaseek.si",
				authorization_endpoint:
					"https://auth.cinaseek.si/api/auth/oauth2/authorize",
			},
			{
				issuer: "https://auth.cinaseek.si",
				accountOrigin: "https://accounts.cinaseek.si",
				appOrigin: "https://token.cinaseek.si",
				clientId: "cinatoken-admin",
				redirectUri: "https://token.cinaseek.si/api/auth/cinaauth/callback",
				postLogoutRedirectUri: "https://token.cinaseek.si/",
				requiredRoles: ["super_admin", "security_admin"],
			},
			{
				state: "state-value",
				nonce: "nonce-value",
				codeVerifier,
				callbackPath: "/dashboard",
				createdAt: Date.now(),
			}
		);

		assert.equal(url.searchParams.get("client_id"), "cinatoken-admin");
		assert.equal(
			url.searchParams.get("redirect_uri"),
			"https://token.cinaseek.si/api/auth/cinaauth/callback"
		);
		assert.equal(url.searchParams.get("resource"), "https://token.cinaseek.si");
		assert.equal(url.searchParams.get("scope"), "openid profile email");
		assert.equal(url.searchParams.get("state"), "state-value");
		assert.equal(url.searchParams.get("nonce"), "nonce-value");
		assert.equal(url.searchParams.get("code_challenge_method"), "S256");
		assert.equal(
			url.searchParams.get("code_challenge"),
			await oauth.calculatePKCECodeChallenge(codeVerifier)
		);
	});
});

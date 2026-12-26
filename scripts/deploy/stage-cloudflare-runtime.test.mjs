import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRetainedAssetReader,
	preservedAdminConfig,
	regenerateSourceIndexes,
	redactCommandOutput,
	retainedAssetPath,
	verifyStagedVersion,
} from "./stage-cloudflare-runtime.mjs";

const runtime = {
	compatibility_date: "2026-08-24",
	compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"],
	assets: {
		html_handling: "auto-trailing-slash",
		not_found_handling: "none",
		raw_run_worker_first: false,
		serve_directly: true,
		base_path: "/",
	},
};
const bindings = [
	{ name: "DATABASE_DRIVER", type: "plain_text", text: "postgres" },
	{ name: "CUSTOM_FLAG", type: "plain_text", text: "false" },
	{ name: "ASSETS", type: "assets" },
	{ name: "IDENTITY_SECRET", type: "secret_text" },
	{ name: "HYPERDRIVE", type: "hyperdrive", id: "pg-target" },
	{ name: "DB", type: "d1", id: "legacy", database_id: "legacy" },
	{
		name: "AUTH",
		type: "service",
		service: "identity",
		environment: "production",
	},
	{ name: "OTHER", type: "service", service: "other", environment: "preview" },
	{
		name: "LIMITER",
		type: "ratelimit",
		namespace_id: "2002",
		simple: { limit: 20, period: 60 },
	},
	{ name: "CHAIN", type: "queue", queue_name: "existing-chain" },
];

test("staging config retains the PostgreSQL target, exact flags and custom variables without serializing secrets or routes", () => {
	const config = preservedAdminConfig(
		{ bindings },
		runtime,
		"/source",
		"account",
	);
	assert.deepEqual(config.vars, {
		DATABASE_DRIVER: "postgres",
		CUSTOM_FLAG: "false",
	});
	assert.deepEqual(config.hyperdrive, [
		{ binding: "HYPERDRIVE", id: "pg-target" },
	]);
	assert.deepEqual(config.d1_databases, [
		{ binding: "DB", database_id: "legacy", database_name: "cinatoken" },
	]);
	assert.deepEqual(config.services, [
		{ binding: "AUTH", service: "identity" },
		{ binding: "OTHER", service: "other", environment: "preview" },
	]);
	assert.deepEqual(config.queues.producers, [
		{ binding: "CHAIN", queue: "existing-chain" },
	]);
	assert.deepEqual(config.ratelimits[0].simple, { limit: 20, period: 60 });
	assert.deepEqual(config.compatibility_flags, runtime.compatibility_flags);
	assert.equal(config.assets.run_worker_first, false);
	assert.equal(config.workers_dev, false);
	assert.equal(config.preview_urls, false);
	assert.equal(config.keep_vars, true);
	assert.deepEqual(config.routes, []);
	assert.ok(!JSON.stringify(config).includes("IDENTITY_SECRET"));
});

test("staging refuses a backend change or an unrecognized binding instead of silently dropping it", () => {
	assert.throws(() =>
		preservedAdminConfig(
			{ bindings: bindings.filter((b) => b.name !== "DATABASE_DRIVER") },
			runtime,
			"/source",
			"account",
		),
	);
	assert.throws(
		() =>
			preservedAdminConfig(
				{
					bindings: [
						...bindings,
						{ name: "NEW", type: "durable_object_namespace" },
					],
				},
				runtime,
				"/source",
				"account",
			),
		/Unsupported binding/,
	);
});

test("retained assets use only canonical public paths", () => {
	assert.equal(
		retainedAssetPath("static/js/app.a1.js"),
		"/web-assets/static/js/app.a1.js",
	);
	assert.equal(
		retainedAssetPath("docs-assets/search/index.json"),
		"/docs-assets/search/index.json",
	);
	for (const path of [
		"",
		"/etc/passwd",
		"../token",
		"a/../token",
		"a//token",
		"a/./token",
		"https://evil.test/x",
		"a\\token",
		"a%2ftoken",
		"a?x",
		"a#x",
	])
		assert.throws(() => retainedAssetPath(path), path);
});

const retained = {
	path: "static/js/app.12345678.js",
	source: "retained",
	bytes: 5,
	sha256: createHash("sha256").update("hello").digest("hex"),
};

test("a 403 switches only this batch of retained assets to the original Worker route", async () => {
	const calls = [];
	const request = async (url, options) => {
		assert.equal(options.redirect, "error");
		calls.push(url);
		return calls.length === 1
			? new Response(null, { status: 403 })
			: new Response("hello");
	};
	const read = createRetainedAssetReader(request);
	const docs = {
		...retained,
		path: "docs-assets/search/" + "a".repeat(64) + "/index.json",
	};
	assert.equal((await read(docs)).toString(), "hello");
	await read(retained);
	await createRetainedAssetReader(request)(retained);
	assert.deepEqual(calls, [
		"https://token.cinaseek.si/" + docs.path,
		"https://cinatoken.com/" + docs.path,
		"https://cinatoken.com/web-assets/" + retained.path,
		"https://token.cinaseek.si/web-assets/" + retained.path,
	]);
});

test("release recovery rejects current or mutable files, redirects, missing files and corrupt bytes", async () => {
	let calls = 0;
	const read = createRetainedAssetReader(async () => {
		calls++;
		return new Response("hello");
	});
	await assert.rejects(read({ ...retained, source: "current" }));
	await assert.rejects(read({ ...retained, path: "index.html" }));
	await assert.rejects(
		read({ ...retained, path: "static/../app.12345678.js" }),
	);
	assert.equal(calls, 0);
	for (const status of [302, 404, 500]) {
		const load = createRetainedAssetReader(async (url) => {
			calls++;
			assert.equal(new URL(url).hostname, "token.cinaseek.si");
			return new Response(null, { status });
		});
		await assert.rejects(load(retained), /Retained asset unavailable/);
	}
	assert.equal(calls, 3);
	for (const body of ["wrong", "too long"]) {
		const load = createRetainedAssetReader(async (url) =>
			new URL(url).hostname === "token.cinaseek.si"
				? new Response(null, { status: 403 })
				: new Response(body),
		);
		await assert.rejects(load(retained), assert.AssertionError);
	}
});

function stagedFixture() {
	return {
		before: { id: "live", bindings, runtime },
		staged: {
			annotations: { "workers/tag": "source" },
			resources: {
				bindings: structuredClone(bindings),
				script_runtime: structuredClone(runtime),
			},
		},
		versions: [{ version_id: "live", percentage: 100 }],
	};
}

test("zero traffic verification accepts API D1 aliases and compatibility flag ordering", () => {
	const { before, staged, versions } = stagedFixture();
	delete staged.resources.bindings.find((b) => b.type === "d1").database_id;
	staged.resources.script_runtime.compatibility_flags.reverse();
	verifyStagedVersion(before, staged, versions, "source");
});

test("zero traffic verification rejects traffic, source, credential-name, target and asset-policy drift", () => {
	for (const mutate of [
		(f) => {
			f.versions[0].version_id = "new";
		},
		(f) => {
			f.staged.annotations["workers/tag"] = "other";
		},
		(f) => {
			f.staged.resources.bindings = f.staged.resources.bindings.filter(
				(b) => b.type !== "secret_text",
			);
		},
		(f) => {
			f.staged.resources.bindings.find((b) => b.type === "hyperdrive").id =
				"another-db";
		},
		(f) => {
			f.staged.resources.script_runtime.assets.raw_run_worker_first = true;
		},
		(f) => {
			f.staged.resources.script_runtime.compatibility_flags = ["nodejs_compat"];
		},
	]) {
		const f = stagedFixture();
		mutate(f);
		assert.throws(() =>
			verifyStagedVersion(f.before, f.staged, f.versions, "source"),
		);
	}
});

test("composed source indexes replace the current-only indexes and must match the exact release hashes", () => {
	const root = mkdtempSync(join(tmpdir(), "staged-source-"));
	const html = Buffer.from("combined html"),
		json = Buffer.from("combined json");
	const manifest = {
		sourceDelivery: { currentArchive: "current", archives: ["old", "current"] },
		files: [
			["sources/index.html", html],
			["sources/index.json", json],
		].map(([path, bytes]) => ({
			path,
			bytes: bytes.length,
			sha256: createHash("sha256").update(bytes).digest("hex"),
		})),
	};
	const generators = {
		sourceIndexBytes: (delivery) => {
			assert.equal(delivery.archives.length, 2);
			return html;
		},
		sourceCatalogBytes: () => json,
	};
	try {
		regenerateSourceIndexes(manifest, root, generators);
		assert.deepEqual(readFileSync(join(root, "sources/index.html")), html);
		assert.deepEqual(readFileSync(join(root, "sources/index.json")), json);
		assert.throws(() =>
			regenerateSourceIndexes(manifest, root, {
				...generators,
				sourceCatalogBytes: () => Buffer.from("wrong"),
			}),
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("failed command diagnostics retain the error while redacting credentials before truncation", () => {
	const result = redactCommandOutput(
		"API failure token-value secret-value key-value at worker.js",
		{
			CLOUDFLARE_API_TOKEN: "token-value",
			OIDC_SECRET: "secret-value",
			DEEPSEEK_API_KEY: "key-value",
		},
	);
	assert.equal(
		result,
		"API failure [redacted] [redacted] [redacted] at worker.js",
	);
});

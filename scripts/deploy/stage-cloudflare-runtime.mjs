import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { isRetainableAsset } from "../../packages/web/scripts/asset-policy.mjs";

export function preservedAdminConfig(settings, runtime, root, account) {
	assert.equal(
		settings.bindings.find((b) => b.name === "DATABASE_DRIVER")?.text,
		"postgres",
	);
	const config = {
		name: "cinatoken-admin",
		account_id: account,
		main: join(root, "packages/admin/worker.ts"),
		compatibility_date: runtime.compatibility_date,
		compatibility_flags: runtime.compatibility_flags,
		workers_dev: false,
		preview_urls: false,
		routes: [],
		keep_vars: true,
		assets: {
			directory: join(root, "packages/admin/.open-next/assets"),
			binding: "ASSETS",
			html_handling: runtime.assets.html_handling,
			not_found_handling: runtime.assets.not_found_handling,
			run_worker_first: runtime.assets.raw_run_worker_first,
		},
		vars: {},
		services: [],
		d1_databases: [],
		hyperdrive: [],
		ratelimits: [],
		queues: { producers: [] },
	};
	for (const b of settings.bindings) {
		switch (b.type) {
			case "plain_text":
				config.vars[b.name] = b.text;
				break;
			case "assets":
				assert.equal(b.name, "ASSETS");
				break;
			case "secret_text":
				break; // Wrangler always inherits existing secrets.
			case "service":
				config.services.push({
					binding: b.name,
					service: b.service,
					...(b.environment && b.environment !== "production"
						? { environment: b.environment }
						: {}),
				});
				break;
			case "d1":
				config.d1_databases.push({
					binding: b.name,
					database_id: b.id,
					database_name: "cinatoken",
				});
				break;
			case "hyperdrive":
				config.hyperdrive.push({ binding: b.name, id: b.id });
				break;
			case "ratelimit":
				config.ratelimits.push({
					name: b.name,
					namespace_id: b.namespace_id,
					simple: b.simple,
				});
				break;
			case "queue":
				config.queues.producers.push({ binding: b.name, queue: b.queue_name });
				break;
			default:
				throw new Error(`Unsupported binding type: ${b.type}`);
		}
	}
	return config;
}

export function verifyStagedVersion(before, staged, versions, sourceSha) {
	const normalize = (rows) =>
		rows
			.map((b) => {
				const copy = { ...b };
				if (copy.type === "d1") delete copy.database_id;
				return copy;
			})
			.sort((a, b) => a.name.localeCompare(b.name));
	assert.equal(staged.annotations["workers/tag"], sourceSha);
	assert.deepEqual(
		normalize(staged.resources.bindings),
		normalize(before.bindings),
	);
	assert.deepEqual(
		staged.resources.script_runtime.assets,
		before.runtime.assets,
	);
	assert.equal(
		staged.resources.script_runtime.compatibility_date,
		before.runtime.compatibility_date,
	);
	assert.deepEqual(
		[...staged.resources.script_runtime.compatibility_flags].sort(),
		[...before.runtime.compatibility_flags].sort(),
	);
	assert.deepEqual(versions, [{ version_id: before.id, percentage: 100 }]);
}

export function retainedAssetPath(path) {
	assert.ok(typeof path === "string" && path.length > 0 && !isAbsolute(path));
	assert.ok(
		!path.includes("\\") &&
			!path.includes("%") &&
			!path.includes("?") &&
			!path.includes("#"),
	);
	assert.equal(posix.normalize(path), path);
	assert.ok(!path.split("/").some((part) => part === ".." || part === "."));
	return path.startsWith("docs-assets/") ? "/" + path : "/web-assets/" + path;
}

export function createRetainedAssetReader(request = fetch) {
	const primary = "https://token.cinaseek.si";
	let origin = primary;
	return async (file) => {
		assert.equal(file.source, "retained");
		assert.ok(isRetainableAsset(file.path));
		const path = retainedAssetPath(file.path);
		const read = () =>
			request(origin + path, {
				redirect: "error",
				signal: AbortSignal.timeout(90_000),
			});
		let response = await read();
		// Both public asset routes serve the same Worker. Some CI runners
		// receive 403 on the new host. Only use the legacy route for this run.
		if (response.status === 403 && origin === primary) {
			await response.body?.cancel();
			origin = "https://cinatoken.com";
			response = await read();
		}
		assert.equal(
			response.status,
			200,
			`Retained asset unavailable: ${file.path}`,
		);
		const data = Buffer.from(await response.arrayBuffer());
		assert.equal(data.length, file.bytes);
		assert.equal(createHash("sha256").update(data).digest("hex"), file.sha256);
		return data;
	};
}

export function regenerateSourceIndexes(manifest, assets, generators) {
	for (const [path, bytes] of [
		[
			"sources/index.html",
			generators.sourceIndexBytes(manifest.sourceDelivery),
		],
		[
			"sources/index.json",
			generators.sourceCatalogBytes(manifest.sourceDelivery),
		],
	]) {
		const expected = manifest.files.find((file) => file.path === path);
		assert.ok(expected, "Source index missing from the release manifest");
		assert.equal(bytes.length, expected.bytes);
		assert.equal(
			createHash("sha256").update(bytes).digest("hex"),
			expected.sha256,
		);
		mkdirSync(join(assets, "sources"), { recursive: true });
		writeFileSync(join(assets, path), bytes);
	}
}

export function redactCommandOutput(output, env) {
	for (const [name, value] of Object.entries(env))
		if (/TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY/.test(name) && value)
			output = output.replaceAll(value, "[redacted]");
	return output;
}

async function main() {
	const root = resolve(process.env.STAGE_SOURCE_ROOT || "."),
		target = process.env.STAGE_TARGET;
	const sha = process.env.STAGE_SOURCE_SHA,
		account = process.env.CLOUDFLARE_ACCOUNT_ID;
	assert.ok(target === "admin" || target === "web");
	assert.match(sha || "", /^[a-f0-9]{40}$/);
	assert.match(account || "", /^[a-f0-9]{32}$/);
	assert.ok(process.env.CLOUDFLARE_API_TOKEN);
	assert.equal(
		execFileSync("git", ["rev-parse", "HEAD"], {
			cwd: root,
			encoding: "utf8",
		}).trim(),
		sha,
	);
	const out = resolve(
		process.env.STAGE_OUTPUT_DIR || join(root, ".wrangler/staged-runtime"),
	);
	mkdirSync(out, { recursive: true, mode: 0o700 });
	async function api(path) {
		const response = await fetch(
			`https://api.cloudflare.com/client/v4/${path}`,
			{
				headers: {
					Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
				},
				signal: AbortSignal.timeout(60_000),
			},
		);
		const data = await response.json();
		assert.ok(
			response.ok && data.success,
			`Cloudflare API error: ${data.errors?.map((e) => e.code).join(",")}`,
		);
		return data.result;
	}
	const name = `cinatoken-${target}`,
		prefix = `accounts/${account}/workers/scripts/${name}`;
	const original = (await api(`${prefix}/deployments`)).deployments[0].versions;
	assert.equal(original.length, 1);
	assert.equal(original[0].percentage, 100);
	const settings = await api(`${prefix}/settings`),
		live = await api(`${prefix}/versions/${original[0].version_id}`);
	const before = {
		id: original[0].version_id,
		bindings: settings.bindings,
		runtime: live.resources.script_runtime,
	};
	const vars = Object.fromEntries(
		settings.bindings
			.filter((b) => b.type === "plain_text")
			.map((b) => [b.name, b.text]),
	);
	const routesPath = `zones/${process.env.CLOUDFLARE_ZONE_ID}/workers/routes`;
	const routesBefore = await api(routesPath);
	const otherNames = [
		"cinatoken-admin",
		"cinatoken-web",
		"cinatoken-proxy",
		"cinatoken-chain-worker",
	].filter((n) => n !== name);
	const otherVersions = {};
	for (const worker of otherNames)
		otherVersions[worker] = (
			await api(`accounts/${account}/workers/scripts/${worker}/deployments`)
		).deployments[0].versions;
	const env = { ...process.env, ...vars, WRANGLER_SEND_METRICS: "false" };
	function run(args, extra = {}) {
		const result = spawnSync(process.execPath, args, {
			cwd: root,
			env: { ...env, ...extra },
			encoding: "utf8",
			maxBuffer: 8 * 1024 * 1024,
		});
		writeFileSync(
			join(out, "command.log"),
			(result.stdout || "") + (result.stderr || ""),
			{ mode: 0o600 },
		);
		if (result.status !== 0)
			console.error(
				redactCommandOutput(
					(result.stdout || "") + (result.stderr || ""),
					env,
				).slice(-2500),
			);
		assert.equal(
			result.status,
			0,
			`Release command failed; inspect runner command.log (exit ${result.status})`,
		);
		return result.stdout;
	}
	let configPath;
	if (target === "admin") {
		configPath = join(out, "wrangler.admin.json");
		writeFileSync(
			configPath,
			JSON.stringify(
				preservedAdminConfig(settings, before.runtime, root, account),
			),
			{ mode: 0o600 },
		);
	} else {
		const encoded = process.env.STAGE_WEB_MANIFEST || "";
		assert.ok(encoded.length > 0 && encoded.length < 65_000);
		const bytes = gunzipSync(Buffer.from(encoded, "base64"), {
			maxOutputLength: 4 * 1024 * 1024,
		});
		const manifest = JSON.parse(bytes),
			release = manifest.releaseId;
		assert.match(release, /^production-console-[a-f0-9]{12}$/);
		assert.equal(manifest.currentReleaseId, sha);
		assert.ok(manifest.files.length > 0 && manifest.files.length <= 10_000);
		const directory = join(root, ".release/web", release);
		// The CI artifact has already been copied here by the workflow.
		const readRetainedAsset = createRetainedAssetReader();
		for (const file of manifest.files) {
			retainedAssetPath(file.path);
			const path = join(directory, "assets", file.path);
			assert.ok(
				Number.isSafeInteger(file.bytes) &&
					file.bytes > 0 &&
					file.bytes <= 20 * 1024 * 1024,
			);
			assert.match(file.sha256, /^[a-f0-9]{64}$/);
			if (!existsSync(path)) {
				const data = await readRetainedAsset(file);
				mkdirSync(dirname(path), { recursive: true });
				writeFileSync(path, data);
			}
		}
		const generators = await import(
			pathToFileURL(join(root, "packages/web/scripts/source-delivery.mjs")).href
		);
		regenerateSourceIndexes(manifest, join(directory, "assets"), generators);
		writeFileSync(join(directory, "manifest.json"), bytes);
		writeFileSync(
			join(directory, "manifest.sha256"),
			createHash("sha256").update(bytes).digest("hex") + "\n",
		);
		run(["packages/web/scripts/package-release.mjs", "--verify", release]);
		run(["packages/web/scripts/gen-web-wrangler.mjs", "--release", release]);
		configPath = join(root, "packages/web/wrangler.web.jsonc");
		const config = JSON.parse(readFileSync(configPath));
		config.keep_vars = true;
		writeFileSync(configPath, JSON.stringify(config));
	}
	const log = run([
		"node_modules/wrangler/bin/wrangler.js",
		"versions",
		"upload",
		"--config",
		configPath,
		"--tag",
		sha,
		"--message",
		"Verified identity and session fixes; staged with zero traffic",
		"--keep-vars",
		...(target === "admin" ? ["--minify", "--upload-source-maps=false"] : []),
	]);
	const id = log.match(/Worker Version ID:\s*([a-f0-9-]{36})/)?.[1];
	assert.ok(id, "Staged version ID was not returned");
	const staged = await api(`${prefix}/versions/${id}`);
	verifyStagedVersion(
		before,
		staged,
		(await api(`${prefix}/deployments`)).deployments[0].versions,
		sha,
	);
	assert.deepEqual(await api(routesPath), routesBefore);
	for (const worker of otherNames)
		assert.deepEqual(
			(await api(`accounts/${account}/workers/scripts/${worker}/deployments`))
				.deployments[0].versions,
			otherVersions[worker],
		);
	const access = await api(`${prefix}/subdomain`);
	assert.equal(access.enabled, false);
	assert.equal(access.previews_enabled, false);
	const report = {
		at: new Date().toISOString(),
		worker: name,
		version: id,
		previousVersion: before.id,
		sourceCommit: sha,
		traffic: 0,
		bindingsPreserved: true,
		routesPreserved: true,
		otherWorkersPreserved: true,
		passed: true,
	};
	writeFileSync(
		join(out, "stage-report.json"),
		JSON.stringify(report, null, 2),
	);
	console.log(JSON.stringify(report));
}
if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
	await main();

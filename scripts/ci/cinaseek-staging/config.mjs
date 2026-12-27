// Isolated fixtures only. This generator does not create, migrate or deploy anything.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STAGING_ACCOUNT } from '../../deploy/prepare-proxy-staging.mjs';

export const databaseName = 'cinatoken-seek-staging';
const root = resolve(import.meta.dirname, '../../..');
const output = join(root, '.wrangler/staging/seek');
// Wrangler joins the tsconfig path with the config directory, even for absolute inputs.
const fromConfig = (file) => relative(output, resolve(root, file));
const placeholder = '00000000-0000-4000-8000-000000000000';

export async function readAccount(path, query) {
	const token = process.env.CLOUDFLARE_API_TOKEN;
	assert.ok(token, 'Provide CLOUDFLARE_API_TOKEN for read-only checks');
	const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + STAGING_ACCOUNT + path, {
		headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
		redirect: 'error',
		signal: AbortSignal.timeout(20000),
		...(query && { method: 'POST', body: JSON.stringify({ sql: query }) }),
	});
	assert.ok(response.ok, 'Staging check failed, HTTP ' + response.status);
	const data = await response.json();
	assert.ok(data.success, 'Cloudflare API reported an error');
	return data.result;
}

export async function verifiedDatabase(id) {
	assert.match(id ?? '', /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'Invalid CINASEEK_STAGING_D1_ID');
	const database = await readAccount('/d1/database/' + id);
	assert.ok(database.uuid === id && database.name === databaseName, 'Refusing a different database');
	return id;
}

export function configs(id = placeholder) {
	const common = {
		account_id: STAGING_ACCOUNT,
		compatibility_date: '2026-08-24',
		compatibility_flags: ['nodejs_compat', 'enable_request_signal'],
		workers_dev: false,
		preview_urls: false,
		routes: [],
		send_metrics: false,
		triggers: { crons: [] },
		observability: { enabled: false },
		limits: { cpu_ms: 1000 },
		minify: true,
		upload_source_maps: false,
	};
	const token = {
		...common,
		vars: {
			CINASEEK_ORIGIN: 'https://seek.example',
			CINASEEK_CHAT_ENABLED: 'true',
			DATABASE_DRIVER: 'd1',
			REQUEST_BODY_LOGGING: 'off',
			BATCH_API_ENABLED: 'false',
		},
		d1_databases: [
			{
				binding: 'DB',
				database_id: id,
				database_name: databaseName,
				migrations_dir: fromConfig('packages/core/migrations-d1'),
			},
		],
	};
	const admin = {
		...token,
		name: 'cinatoken-admin-seek-staging',
		main: fromConfig('scripts/ci/cinaseek-staging/admin.ts'),
		tsconfig: fromConfig('packages/admin/tsconfig.json'),
		secrets: { required: ['SHARED_KEY_ENCRYPTION_SECRET', 'CINASEEK_SERVICE_SECRET'] },
	};
	const proxy = {
		...token,
		name: 'cinatoken-proxy-seek-staging',
		main: fromConfig('scripts/ci/cinaseek-staging/proxy.ts'),
		secrets: { required: ['SHARED_KEY_ENCRYPTION_SECRET', 'CINASEEK_INFERENCE_SECRET'] },
	};
	const check = {
		...common,
		name: 'cinaseek-token-staging',
		main: fromConfig('../cinaseek/scripts/preview/cinatoken-contract.mjs'),
		services: [
			{ binding: 'CINATOKEN_ADMIN', service: admin.name },
			{ binding: 'CINATOKEN_PROXY', service: proxy.name },
		],
		vars: {
			PUBLIC_BASE_URL: token.vars.CINASEEK_ORIGIN,
			CINATOKEN_STAGING: 'true',
			CF_ACCESS_ISS: 'https://example.cloudflareaccess.com',
			CF_ACCESS_AUD: 'aud',
		},
		secrets: { required: ['CINASEEK_SERVICE_SECRET', 'CINASEEK_INFERENCE_SECRET', 'CINASEEK_CHECK_SECRET'] },
	};
	return { admin, proxy, check };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	assert.equal(process.argv.length, 2, 'No arguments accepted');
	const id = process.env.CINASEEK_STAGING_D1_ID;
	const result = configs(id ? await verifiedDatabase(id) : placeholder);
	mkdirSync(output, { recursive: true, mode: 0o700 });
	for (const [part, config] of Object.entries(result))
		writeFileSync(join(output, part + '.json'), JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
	console.log(
		'Prepared configs in .wrangler/staging/seek with ' + (id ? 'verified D1' : 'placeholder D1 for local builds only'),
	);
}

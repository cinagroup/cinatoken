import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configs, databaseName, verifiedDatabase } from './config.mjs';
import { checkRevoked } from './probe.mjs';
import { verifyService, verifySettlement } from './verify.mjs';

const id = '11111111-1111-4111-8111-111111111111';

test('private probe accepts only the expected read-only result and never follows redirects', async () => {
	const secret = 'test'.repeat(10);
	const expected = { status: 'unlinked', chat: false, models: 0, published: 1 };
	let requests = 0;
	let denial = 404;
	let result = expected;
	let cache = 'no-store';
	const binding = {
		async fetch(url, options) {
			requests++;
			assert.equal(url, 'https://seek.example/check');
			assert.equal(options.method, 'GET');
			assert.equal(options.redirect, 'manual');
			if (!options.headers) return new Response(null, { status: denial });
			assert.equal(options.headers.authorization, 'Bearer ' + secret);
			return Response.json(result, { headers: { 'cache-control': cache } });
		},
	};
	await assert.rejects(checkRevoked(binding, ''), /CINASEEK_CHECK_SECRET/);
	assert.equal(requests, 0);
	denial = 302;
	await assert.rejects(checkRevoked(binding, secret), /reject anonymous/);
	assert.equal(requests, 1);
	denial = 404;
	assert.deepEqual(await checkRevoked(binding, secret), expected);
	for (const changes of [{ chat: true }, { models: 1 }, { published: 0 }, { status: 'active' }, { user: 'extra' }]) {
		result = { ...expected, ...changes };
		await assert.rejects(checkRevoked(binding, secret), /Unexpected post-revocation/);
	}
	result = expected;
	cache = 'public';
	await assert.rejects(checkRevoked(binding, secret), assert.AssertionError);
});

test('staging uses only the private workers and its own database', () => {
	const { admin, proxy, check } = configs();
	assert.deepEqual(
		[admin.name, proxy.name, check.name],
		['cinatoken-admin-seek-staging', 'cinatoken-proxy-seek-staging', 'cinaseek-token-staging'],
	);
	for (const worker of [admin, proxy, check]) {
		assert.equal(worker.workers_dev, false);
		assert.equal(worker.preview_urls, false);
		assert.deepEqual(worker.routes, []);
		assert.deepEqual(worker.triggers, { crons: [] });
		assert.equal(worker.observability.enabled, false);
		assert.ok(!worker.queues && !worker.assets && !worker.kv_namespaces);
	}
	assert.equal(admin.tsconfig, '../../../packages/admin/tsconfig.json');
	assert.equal(check.d1_databases, undefined);
	assert.equal(check.vars.CINATOKEN_STAGING, 'true');
	assert.deepEqual(
		check.services.map((s) => s.service),
		[admin.name, proxy.name],
	);
	for (const worker of [admin, proxy]) {
		assert.equal(worker.d1_databases.length, 1);
		assert.equal(worker.d1_databases[0].database_id, '00000000-0000-4000-8000-000000000000');
		assert.equal(worker.d1_databases[0].database_name, 'cinatoken-seek-staging');
		assert.equal(worker.vars.CINASEEK_ORIGIN, 'https://seek.example');
		assert.equal(worker.vars.REQUEST_BODY_LOGGING, 'off');
		assert.equal(worker.vars.BATCH_API_ENABLED, 'false');
	}
});

function mockAccount(t, values) {
	const original = process.env.CLOUDFLARE_API_TOKEN;
	process.env.CLOUDFLARE_API_TOKEN = 'fixture-only';
	t.after(() => {
		if (original === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
		else process.env.CLOUDFLARE_API_TOKEN = original;
	});
	t.mock.method(globalThis, 'fetch', async (url, init) => {
		assert.equal(new URL(url).origin, 'https://api.cloudflare.com');
		assert.equal(init.redirect, 'error');
		const suffix = new URL(url).pathname.split('/').at(-1);
		if (suffix === 'query') {
			const { sql } = JSON.parse(init.body);
			assert.match(sql, /^(SELECT|PRAGMA foreign_key_check)/);
			assert.ok(!sql.includes(';'));
			return Response.json({
				success: true,
				result: [{ success: true, results: sql.startsWith('SELECT') ? [values.row] : [] }],
			});
		}
		assert.equal(init.method, undefined);
		assert.ok(Object.hasOwn(values, suffix), suffix);
		return Response.json({ success: true, result: values[suffix] });
	});
}

test('refuses a different D1 even if its name or identifier alone matches', async (t) => {
	const values = { [id]: { uuid: id, name: databaseName } };
	mockAccount(t, values);
	assert.equal(await verifiedDatabase(id), id);
	values[id].name = 'cinatoken-staging';
	await assert.rejects(verifiedDatabase(id), /different database/);
	values[id] = { name: databaseName, uuid: 'different' };
	await assert.rejects(verifiedDatabase(id), /different database/);
	await assert.rejects(verifiedDatabase('../other'), /Invalid/);
});

test('refuses public routes, schedules, unexpected bindings and redirected services', async (t) => {
	const config = configs(id).check;
	const values = {
		settings: {
			limits: { cpu_ms: 1000 },
			bindings: [
				...Object.entries(config.vars).map(([name, text]) => ({ name, text, type: 'plain_text' })),
				...config.secrets.required.map((name) => ({ name, type: 'secret_text' })),
				...config.services.map((s) => ({ name: s.binding, type: 'service', service: s.service })),
			],
		},
		subdomain: { enabled: false, previews_enabled: false },
		schedules: { schedules: [] },
		domains: [],
		routes: [],
		[config.name]: { default_environment: { environment: 'production' } },
		deployments: { deployments: [{ versions: [{ version_id: 'fixture', percentage: 100 }] }] },
	};
	const original = structuredClone(values);
	mockAccount(t, values);
	assert.equal((await verifyService(config)).version, 'fixture');
	for (const mutate of [
		() => (values.subdomain.enabled = true),
		() => (values.subdomain.previews_enabled = true),
		() => values.routes.push({}),
		() => values.domains.push({}),
		() => values.schedules.schedules.push({}),
		() => values.settings.bindings.push({ name: 'DB', type: 'd1' }),
		() => (values.settings.bindings.at(-1).service = 'unexpected'),
		() => (values.settings.bindings[0].text = 'https://other.invalid'),
		() => values.settings.bindings.pop(),
	]) {
		mutate();
		await assert.rejects(verifyService(config), assert.AssertionError);
		Object.assign(values, structuredClone(original));
	}
});

test('read-only reconciliation refuses active credentials, unresolved grants and nonzero or duplicate settlement', async (t) => {
	const values = {
		row: {
			migrations: 91,
			last_migration: '0095_application_grants.sql',
			users: 1,
			providers: 1,
			models: 1,
			unchanged_budgets: 1,
			test_providers: 1,
			zero_price_models: 1,
			zero_price_endpoints: 1,
			disabled_keys: 1,
			succeeded: 1,
			live_or_pending: 0,
			revoked: 1,
			active_keys: 0,
			active_admin_keys: 0,
			claims: 1,
			logs: 1,
			tokens: 12,
			charged: 0,
		},
	};
	mockAccount(t, values);
	assert.deepEqual(await verifySettlement(id), values.row);
	for (const field of [
		'charged',
		'unchanged_budgets',
		'test_providers',
		'zero_price_models',
		'zero_price_endpoints',
		'succeeded',
		'disabled_keys',
		'live_or_pending',
		'active_keys',
		'active_admin_keys',
		'claims',
		'logs',
		'tokens',
	]) {
		values.row[field]++;
		await assert.rejects(verifySettlement(id), assert.AssertionError);
		values.row[field]--;
	}
});

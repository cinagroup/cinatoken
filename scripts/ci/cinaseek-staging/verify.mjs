// Read-only. Reads Cloudflare settings and aggregate fixture counts, never user or key data.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { configs, readAccount, verifiedDatabase } from './config.mjs';

export function assertBindings(config, settings) {
	const expected = [
		...Object.keys(config.vars).map((name) => ({ name, type: 'plain_text', text: config.vars[name] })),
		...config.secrets.required.map((name) => ({ name, type: 'secret_text' })),
		...(config.d1_databases ?? []).map((d) => ({ name: d.binding, type: 'd1', id: d.database_id })),
		...(config.services ?? []).map((s) => ({ name: s.binding, type: 'service', service: s.service })),
	];
	assert.equal(settings.bindings.length, expected.length, 'Unexpected binding count');
	for (const template of expected) {
		const match = settings.bindings.find((b) => b.name === template.name);
		// Do not put the actual binding values into assertion errors.
		assert.ok(
			match && Object.entries(template).every(([key, value]) => match[key] === value),
			config.name + ' binding mismatch for ' + template.name,
		);
		if (match.type === 'service') assert.ok(!match.environment || match.environment === 'production');
	}
	assert.ok(!settings.logpush && !settings.observability?.enabled && !settings.tail_consumers?.length);
	assert.equal(settings.limits?.cpu_ms, config.limits.cpu_ms);
}

export async function verifyService(config) {
	const base = '/workers/scripts/' + config.name;
	const service = '/workers/services/' + config.name;
	const settings = await readAccount(base + '/settings');
	const subdomain = await readAccount(base + '/subdomain');
	const crons = await readAccount(base + '/schedules');
	const domains = await readAccount('/workers/domains?service=' + config.name);
	const metadata = await readAccount(service);
	const deployments = await readAccount(base + '/deployments');
	assertBindings(config, settings);
	assert.equal(subdomain.enabled, false);
	assert.equal(subdomain.previews_enabled, false);
	assert.equal(crons.schedules.length, 0);
	assert.equal(domains.length, 0);
	const environment = metadata.default_environment.environment;
	const routes = await readAccount(
		service + '/environments/' + encodeURIComponent(environment) + '/routes?show_zonename=true',
	);
	assert.equal(routes.length, 0);
	const versions = deployments.deployments[0].versions;
	assert.equal(versions.length, 1);
	assert.equal(versions[0].percentage, 100);
	return { name: config.name, version: versions[0].version_id, publicIngress: false, crons: 0 };
}

export async function verifySettlement(id) {
	const query = async (sql) => {
		const [result] = await readAccount('/d1/database/' + id + '/query', sql);
		assert.ok(result.success);
		return result.results;
	};
	const [row] = await query(`SELECT
  (SELECT COUNT(*) FROM d1_migrations) AS migrations,
  (SELECT MAX(name) FROM d1_migrations) AS last_migration,
  (SELECT COUNT(*) FROM users) AS users,
  (SELECT COUNT(*) FROM providers) AS providers,
  (SELECT COUNT(*) FROM models) AS models,
  (SELECT COUNT(*) FROM users WHERE budget_max=10 AND budget_spent=0) AS unchanged_budgets,
  (SELECT COUNT(*) FROM providers WHERE id='fixture'
    AND json_extract(endpoints,'$.openai.endpoints.chat')='https://provider.invalid/v1/chat/completions') AS test_providers,
  (SELECT COUNT(*) FROM models WHERE id='text' AND json_array_length(pricing_profile,'$.tiers')=1
    AND json_extract(pricing_profile,'$.tiers[0].input_price')=0
    AND json_extract(pricing_profile,'$.tiers[0].output_price')=0) AS zero_price_models,
  (SELECT COUNT(*) FROM model_endpoints WHERE model_id='text' AND provider_id='fixture'
    AND json_extract(pricing,'$.prompt')='0' AND json_extract(pricing,'$.completion')='0') AS zero_price_endpoints,
  (SELECT COUNT(*) FROM api_keys WHERE status='disabled') AS disabled_keys,
  (SELECT COUNT(*) FROM application_grants WHERE status!='revoked') AS live_or_pending,
  (SELECT COUNT(*) FROM application_grants WHERE status='revoked') AS revoked,
  (SELECT COUNT(*) FROM api_keys WHERE status='active') AS active_keys,
  (SELECT COUNT(*) FROM admin_api_keys WHERE status='active') AS active_admin_keys,
  (SELECT COUNT(*) FROM application_requests) AS claims,
  COUNT(*) AS logs, COUNT(CASE WHEN status='success' THEN 1 END) AS succeeded, COALESCE(SUM(total_tokens),0) AS tokens, COALESCE(SUM(charged_cost),0) AS charged
FROM api_key_request_logs`);
	assert.equal((await query('PRAGMA foreign_key_check')).length, 0);
	assert.deepEqual(row, {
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
	});
	return row;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	assert.equal(process.argv.length, 2, 'No arguments accepted');
	const id = await verifiedDatabase(process.env.CINASEEK_STAGING_D1_ID);
	for (const config of Object.values(configs(id))) console.log(await verifyService(config));
	console.log(await verifySettlement(id));
}

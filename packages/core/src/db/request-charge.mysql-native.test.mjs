// Explicit owned CI service only. Creates and drops its own random database;
// never accepts a URL, host, database name, or ambient production credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createConnection, createPool } from 'mysql2/promise';
import { createMySqlRequestLogsRepository } from './mysql/request-logs.impl.ts';
import { createMySqlAdminAnalyticsRepository } from './mysql/admin-analytics.impl.ts';

test('native MySQL Activity retains micro-units across owner-bound settlement reads', {
	timeout: 120_000,
	skip: process.env.GATEWAY_ACTIVITY_MYSQL_TEST !== 'owned-ci-service',
}, async () => {
	const port = Number(process.env.GATEWAY_ACTIVITY_MYSQL_PORT);
	assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
	assert.ok(process.env.GATEWAY_ACTIVITY_MYSQL_PASSWORD);
	const connection = {
		host: '127.0.0.1', port, user: 'root',
		password: process.env.GATEWAY_ACTIVITY_MYSQL_PASSWORD,
		serverPublicKey: process.env.GATEWAY_ACTIVITY_MYSQL_PUBLIC_KEY,
		dateStrings: true, timezone: 'Z', multipleStatements: false,
	};
	const name = 'activity_settlement_' + randomUUID().replaceAll('-', '');
	assert.match(name, /^activity_settlement_[a-f0-9]{32}$/u);
	const admin = await createConnection(connection);
	let pool, created = false;
	try {
		await admin.query(`CREATE DATABASE \`${name}\``);
		created = true;
		pool = createPool({ ...connection, database: name, connectionLimit: 1 });
		await pool.query('SET SESSION div_precision_increment = 4');
		await pool.query("SET SESSION time_zone = '+00:00'");
		const [[precision]] = await pool.query('SELECT VERSION() AS version, 1 / 1000000.0 AS divided, 1 * 0.000001 AS multiplied');
		assert.equal(Number(precision.divided), 0, 'default division must reproduce the lost micro-unit');
		assert.equal(Number(precision.multiplied), 0.000001);
		await pool.query('CREATE TABLE users(id VARCHAR(64) PRIMARY KEY, external_system VARCHAR(64))');
		await pool.query("INSERT INTO users VALUES ('alice','cinaauth'),('bob','cinaauth')");
		await pool.query(`CREATE TABLE api_key_request_logs(
			id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64), api_key_id VARCHAR(64),
			workspace_id VARCHAR(64), model_id VARCHAR(64), model_name VARCHAR(64),
			provider_name VARCHAR(64), status VARCHAR(32), input_tokens INT DEFAULT 0,
			output_tokens INT DEFAULT 0, cache_read_tokens INT DEFAULT 0,
			cache_write_tokens INT DEFAULT 0, total_tokens INT DEFAULT 0,
			latency_ms INT DEFAULT 1, charged_cost DECIMAL(18,6),
			budget_charged_micros BIGINT, charged_wallet_cost DECIMAL(18,6),
			metered_cost DECIMAL(18,6) DEFAULT 0, standard_cost DECIMAL(18,6) DEFAULT 0,
			created_at DATETIME(6))`);
		await pool.query(`CREATE TABLE user_budget_reservations(
			request_id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64),
			api_key_id VARCHAR(64), state VARCHAR(32), settled_micros BIGINT)`);
		const fixtures = [
			['known', 0.000020, 20, 'settled', 20],
			['unknown', 0, 0, 'expired', 8257],
			['late-actual', 0.009, 1, 'expired', 1],
			['unbilled', 0.3, 0, null, null],
			['legacy', 0.2, null, null, null],
			['foreign-owner', 0.000003, 3, 'expired', 9000000],
			['foreign-key', 0.000004, 4, 'expired', 9000000],
			['pending', 0.000005, 5, 'dispatched', 9000000],
			['deleted-key', 0.000002, 2, 'settled', 2],
		];
		for (const [id, price, budget, state, settled] of fixtures) {
			const key = id === 'deleted-key' ? null : 'key';
			await pool.query(`INSERT INTO api_key_request_logs(id,user_id,api_key_id,
				workspace_id,model_id,model_name,provider_name,status,charged_cost,
				budget_charged_micros,charged_wallet_cost,created_at)
				VALUES(?, 'alice', ?, 'personal:alice','model','Model','Provider',?,?,?,0,
				'2026-11-29 12:00:00.123456')`, [id, key, id === 'unknown' ? 'error' : 'success', price, budget]);
			if (state) await pool.query('INSERT INTO user_budget_reservations VALUES(?,?,?,?,?)',
				[id, id === 'foreign-owner' ? 'bob' : 'alice', id === 'foreign-key' ? 'other-key' : key, state, settled]);
		}
		await pool.query(`INSERT INTO api_key_request_logs(id,user_id,api_key_id,
			workspace_id,model_id,model_name,provider_name,status,charged_cost,
			budget_charged_micros,created_at) VALUES
			('foreign-user','bob','key','personal:alice','private','Private','Private','success',9,9000000,'2026-11-29 12:00:00'),
			('foreign-workspace','alice','key','other','private','Private','Private','success',9,9000000,'2026-11-29 12:00:00')`);
		const repo = createMySqlRequestLogsRepository({ driver: 'mysql', raw: pool, drizzle: {} });
		const filters = { userId: 'alice', workspaceId: 'personal:alice',
			startDate: '2026-11-29T11:00:00.000Z', endDate: '2026-11-29T13:00:00.000Z' };
		const query = { ...filters, chargeBasis: 'settled' };
		const page = await repo.getRequestLogs(query);
		assert.equal(page.total, 9);
		assert.deepEqual(Object.fromEntries(page.logs.map(row => [row.id, Number(row.settled_charged_cost)])), {
			known: 0.000020, unknown: 0.008257, 'late-actual': 0.000001, unbilled: 0,
			legacy: 0.2, 'foreign-owner': 0.000003, 'foreign-key': 0.000004,
			pending: 0.000005, 'deleted-key': 0.000002,
		});
		assert.equal(Number(page.logs.find(row => row.id === 'unknown').charged_cost), 0);
		assert.equal((await repo.getRequestStatsByRange(query)).chargedCost, 0.208292);
		assert.equal((await repo.getRequestStatsByRange({ ...query, status: 'error' })).chargedCost, 0.008257);
		for (const dimension of ['model', 'provider', 'apiKey']) {
			const groups = await repo.getRequestActivityGroups({ ...query, dimension, limit: 10 });
			assert.equal(groups.length, 1);
			assert.equal(groups[0].chargedCost, dimension === 'apiKey' ? 0.208290 : 0.208292);
		}
		assert.equal((await repo.queryRequestTimeseries({ ...query, granularity: 'hour' }))[0].chargedCost, 0.208292);
		assert.equal((await repo.getRequestStatsByRange(filters)).chargedCost, 0.509034);
		assert.ok((await repo.getRequestLogs(filters)).logs.every(row => !Object.hasOwn(row, 'settled_charged_cost')));
		// Exercise the new Admin aggregates on this same owned native engine.
		await pool.query(`ALTER TABLE users ADD COLUMN email VARCHAR(128), ADD COLUMN budget_max DECIMAL(18,6) DEFAULT 1, ADD COLUMN budget_spent DECIMAL(18,6) DEFAULT 0, ADD COLUMN wallet_granted DECIMAL(18,6) DEFAULT 0, ADD COLUMN wallet_spent DECIMAL(18,6) DEFAULT 0`);
		await pool.query(`ALTER TABLE api_key_request_logs ADD COLUMN user_email VARCHAR(128), ADD COLUMN provider_id VARCHAR(64) DEFAULT 'provider', ADD COLUMN route_group VARCHAR(64) DEFAULT 'default', ADD COLUMN reasoning_tokens INT DEFAULT 0, ADD COLUMN first_reasoning_token_ms INT, ADD COLUMN first_token_ms INT DEFAULT 1, ADD COLUMN stream_duration_ms INT DEFAULT 5, ADD COLUMN upstream_response_ms INT DEFAULT 5, ADD COLUMN upstream_failover_count INT DEFAULT 0, ADD COLUMN upstream_attempt_count INT DEFAULT 1, ADD COLUMN error_message TEXT`);
		await pool.query("UPDATE users SET email=CONCAT(id,'@example.invalid')");
		await pool.query("UPDATE api_key_request_logs SET user_email=CONCAT(user_id,'@example.invalid')");
		await pool.query('CREATE TABLE api_keys(id VARCHAR(64) PRIMARY KEY,name VARCHAR(64),user_id VARCHAR(64))');
		await pool.query("INSERT INTO api_keys VALUES('key','Key','alice'),('idle','Idle','alice')");
		await pool.query('CREATE TABLE providers(id VARCHAR(64) PRIMARY KEY,name VARCHAR(64))');
		await pool.query("INSERT INTO providers VALUES('provider','Provider')");
		await pool.query('CREATE TABLE model_tags(model_id VARCHAR(64),tag VARCHAR(64))');
		await pool.query("INSERT INTO model_tags VALUES('model','tag')");
		const analytics = createMySqlAdminAnalyticsRepository({ driver: 'mysql', raw: pool, drizzle: {} });
		const sum = rows => Math.round(rows.reduce((n, row) => n + Number(row.charged_cost), 0) * 1e6);
		for (const [chargeBasis, expected] of [[undefined, 18509034], ['settled', 18208292]]) {
			const options = { start: '2026-11-29 11:00:00', end: '2026-11-29 13:00:00', ...(chargeBasis ? { chargeBasis } : {}) };
			assert.equal(sum(await analytics.queryModelAnalytics({ ...options, tag: 'tag' })), expected - 18000000);
			assert.equal(sum(await analytics.queryProviderAnalytics({ ...options, tag: 'tag' })), expected - 18000000);
			for (const rows of [
				await analytics.queryUserAnalytics(options),
				await analytics.queryProviderReliability(options),
				await analytics.queryModelProviderReliability(options),
			]) assert.equal(sum(rows), expected);
			assert.equal(sum(await analytics.queryKeyAnalytics({ ...options, userId: 'alice' })), expected - 9000000);
			const overview = await repo.getDashboardOverview({
				chargeBasis, startDate: options.start, endDate: options.end,
				previousStart: '2026-11-29 09:00:00', previousEnd: options.start,
			});
			assert.equal(Math.round(overview.current.charged * 1e6), expected);
			assert.equal(overview.current.requests, 11);
			const summary = await repo.getRequestLogSummary({
				chargeBasis, startDate: filters.startDate, endDate: filters.endDate, groupBy: ['status'], limit: 10,
			});
			assert.equal(sum(summary), expected);
			const error = summary.find(row => row.status === 'error');
			assert.equal(error.charged_cost, chargeBasis ? '0.008257' : '0.000000');
			assert.equal(error.error_charged_cost, error.charged_cost);
		}
		console.log(JSON.stringify({ mysql: precision.version, defaultDivisionLostMicroUnit: true,
			settledMicros: 208292, rows: page.total, adminAggregates: true, scope: 'Owned minimal schema and actual Activity/Admin reads; no accounting writers or production database' }));
	} finally {
		await pool?.end();
		try { if (created) await admin.query(`DROP DATABASE \`${name}\``); }
		finally { await admin.end(); }
	}
});

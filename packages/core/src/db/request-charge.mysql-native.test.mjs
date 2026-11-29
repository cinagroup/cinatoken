// Explicit owned CI service only. Creates and drops its own random database;
// never accepts a URL, host, database name, or ambient production credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createConnection, createPool } from 'mysql2/promise';
import { createMySqlRequestLogsRepository } from './mysql/request-logs.impl.ts';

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
		console.log(JSON.stringify({ mysql: precision.version, defaultDivisionLostMicroUnit: true,
			settledMicros: 208292, rows: page.total, scope: 'Owned minimal schema and actual repository reads; no accounting writers or production database' }));
	} finally {
		await pool?.end();
		try { if (created) await admin.query(`DROP DATABASE \`${name}\``); }
		finally { await admin.end(); }
	}
});

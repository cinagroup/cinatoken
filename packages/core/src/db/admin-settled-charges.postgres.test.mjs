import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createPostgresRequestLogsRepository } from './postgres/request-logs.impl.ts';
import { createPostgresAdminAnalyticsRepository } from './postgres/admin-analytics.impl.ts';

test('Postgres engine Admin settlement aggregates retain owner and legacy boundaries', async () => {
	const db = new PGlite();
	try {
		await db.exec("SET TIME ZONE 'UTC'");
		await db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,external_system TEXT,email TEXT,budget_max NUMERIC(18,6) DEFAULT 1,budget_spent NUMERIC(18,6) DEFAULT 0,wallet_granted NUMERIC(18,6) DEFAULT 0,wallet_spent NUMERIC(18,6) DEFAULT 0);
			INSERT INTO users(id,external_system,email) VALUES('alice','cinaauth','alice@example.invalid'),('bob','cinaauth','bob@example.invalid');
			CREATE TABLE api_keys(id TEXT PRIMARY KEY,name TEXT,user_id TEXT);INSERT INTO api_keys VALUES('key','Key','alice'),('idle','Idle','alice');
			CREATE TABLE providers(id TEXT PRIMARY KEY,name TEXT);INSERT INTO providers VALUES('provider','Provider');
			CREATE TABLE model_tags(model_id TEXT,tag TEXT);INSERT INTO model_tags VALUES('model','tag');
			CREATE TABLE user_budget_reservations(request_id TEXT PRIMARY KEY,user_id TEXT,api_key_id TEXT,state TEXT,settled_micros BIGINT);
			CREATE TABLE api_key_request_logs(id TEXT PRIMARY KEY,user_id TEXT DEFAULT 'alice',api_key_id TEXT,workspace_id TEXT DEFAULT 'personal:alice',
			user_email TEXT DEFAULT 'alice@example.invalid',model_id TEXT DEFAULT 'model',model_name TEXT DEFAULT 'Model',provider_id TEXT DEFAULT 'provider',provider_name TEXT DEFAULT 'Provider',route_group TEXT DEFAULT 'default',
			status TEXT DEFAULT 'success',input_tokens BIGINT DEFAULT 1,output_tokens BIGINT DEFAULT 1,cache_read_tokens BIGINT DEFAULT 0,cache_write_tokens BIGINT DEFAULT 0,reasoning_tokens BIGINT DEFAULT 0,total_tokens BIGINT DEFAULT 2,
			latency_ms BIGINT DEFAULT 10,first_reasoning_token_ms BIGINT,first_token_ms BIGINT DEFAULT 1,stream_duration_ms BIGINT DEFAULT 5,upstream_response_ms BIGINT DEFAULT 5,upstream_failover_count BIGINT DEFAULT 0,upstream_attempt_count BIGINT DEFAULT 1,error_message TEXT,
			charged_cost NUMERIC(18,6),budget_charged_micros BIGINT,charged_wallet_cost NUMERIC(18,6) DEFAULT 0,metered_cost NUMERIC(18,6) DEFAULT 0,standard_cost NUMERIC(18,6) DEFAULT 0,created_at TIMESTAMPTZ DEFAULT '2026-11-29T12:00:00.123456Z')`);
		const fixtures = [
			['known', 0.00002, 20, 'settled', 20],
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
			await db.query(
				'INSERT INTO api_key_request_logs(id,api_key_id,charged_cost,budget_charged_micros,status) VALUES($1,$2,$3,$4,$5)',
				[id, key, price, budget, id === 'unknown' ? 'error' : 'success'],
			);
			if (state)
				await db.query('INSERT INTO user_budget_reservations VALUES($1,$2,$3,$4,$5)', [
					id,
					id === 'foreign-owner' ? 'bob' : 'alice',
					id === 'foreign-key' ? 'other-key' : key,
					state,
					settled,
				]);
		}
		const client = {
			driver: 'postgres',
			raw: { unsafe: async (sql, params) => (await db.query(sql, params)).rows },
			drizzle: {},
		};
		const logs = createPostgresRequestLogsRepository(client),
			analytics = createPostgresAdminAnalyticsRepository(client),
			range = { start: '2026-11-29T11:00:00Z', end: '2026-11-29T13:00:00Z' };
		const total = (rows) => Math.round(rows.reduce((n, row) => n + Number(row.charged_cost), 0) * 1e6);
		for (const [chargeBasis, expected] of [
			[undefined, 509034],
			['settled', 208292],
		]) {
			const options = { ...range, ...(chargeBasis ? { chargeBasis } : {}) };
			for (const [index, rows] of [
				await analytics.queryModelAnalytics({ ...options, tag: 'tag' }),
				await analytics.queryProviderAnalytics({ ...options, tag: 'tag' }),
				await analytics.queryUserAnalytics(options),
				await analytics.queryKeyAnalytics({ ...options, userId: 'alice' }),
				await analytics.queryProviderReliability(options),
				await analytics.queryModelProviderReliability(options),
			].entries())
				assert.equal(total(rows), expected, `aggregate ${index}: ${JSON.stringify(rows)}`);
			const overview = await logs.getDashboardOverview({
				chargeBasis,
				startDate: range.start,
				endDate: range.end,
				previousStart: '2026-11-29T09:00:00Z',
				previousEnd: range.start,
			});
			assert.equal(Math.round(overview.current.charged * 1e6), expected);
			assert.equal(overview.current.requests, 9);
			assert.equal(overview.previous.requests, 0);
			const summary = await logs.getRequestLogSummary({
				chargeBasis,
				startDate: range.start,
				endDate: range.end,
				groupBy: ['status'],
				limit: 10,
			});
			assert.equal(total(summary), expected);
			const error = summary.find((x) => x.status === 'error');
			assert.equal(error.charged_cost, chargeBasis ? '0.008257' : '0.000000');
			assert.equal(error.error_charged_cost, error.charged_cost);
		}
	} finally {
		await db.close();
	}
});

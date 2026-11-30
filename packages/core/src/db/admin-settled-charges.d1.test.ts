import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import type { D1Database, D1PreparedStatement, D1Result } from '@cloudflare/workers-types';
import type { D1DatabaseClient } from '../storage/database-client';
import { createD1RequestLogsRepository } from './d1/request-logs.impl';
import { createD1AdminAnalyticsRepository } from './d1/admin-analytics.impl';

class Statement {
	constructor(
		private db: DatabaseSync,
		private sql: string,
		private values: SQLInputValue[] = [],
	) {}
	bind(...values: SQLInputValue[]): D1PreparedStatement {
		return new Statement(this.db, this.sql, values) as unknown as D1PreparedStatement;
	}
	first<T>(): T | null {
		return (this.db.prepare(this.sql).get(...this.values) as T) ?? null;
	}
	all<T>(): D1Result<T> {
		return { success: true, results: this.db.prepare(this.sql).all(...this.values), meta: {} } as D1Result<T>;
	}
}

// Minimal read schema deliberately admits corrupt/foreign ledger candidates so
// projections must defend their own owner/key/state boundary. This does not test writers.
test('Admin final-charge reads reconcile each aggregate and preserve legacy pricing', async () => {
	const db = new DatabaseSync(':memory:');
	try {
		db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,external_system TEXT,email TEXT,budget_max REAL DEFAULT 1,budget_spent REAL DEFAULT 0,wallet_granted REAL DEFAULT 0,wallet_spent REAL DEFAULT 0);
			INSERT INTO users(id,external_system,email) VALUES('alice','cinaauth','alice@example.invalid'),('bob','cinaauth','bob@example.invalid');
			CREATE TABLE api_keys(id TEXT PRIMARY KEY,name TEXT,user_id TEXT);INSERT INTO api_keys VALUES('key','Key','alice'),('idle','Idle','alice');
			CREATE TABLE providers(id TEXT PRIMARY KEY,name TEXT);INSERT INTO providers VALUES('provider','Provider');
			CREATE TABLE model_tags(model_id TEXT,tag TEXT);INSERT INTO model_tags VALUES('model','tag');
			CREATE TABLE user_budget_reservations(request_id TEXT PRIMARY KEY,user_id TEXT,api_key_id TEXT,state TEXT,settled_micros INTEGER);
			CREATE TABLE api_key_request_logs(id TEXT PRIMARY KEY,user_id TEXT DEFAULT 'alice',api_key_id TEXT,workspace_id TEXT DEFAULT 'personal:alice',
			user_email TEXT DEFAULT 'alice@example.invalid',model_id TEXT DEFAULT 'model',model_name TEXT DEFAULT 'Model',provider_id TEXT DEFAULT 'provider',provider_name TEXT DEFAULT 'Provider',route_group TEXT DEFAULT 'default',
			status TEXT DEFAULT 'success',input_tokens INTEGER DEFAULT 1,output_tokens INTEGER DEFAULT 1,cache_read_tokens INTEGER DEFAULT 0,cache_write_tokens INTEGER DEFAULT 0,reasoning_tokens INTEGER DEFAULT 0,total_tokens INTEGER DEFAULT 2,
			latency_ms INTEGER DEFAULT 10,first_reasoning_token_ms INTEGER,first_token_ms INTEGER DEFAULT 1,stream_duration_ms INTEGER DEFAULT 5,upstream_response_ms INTEGER DEFAULT 5,upstream_failover_count INTEGER DEFAULT 0,upstream_attempt_count INTEGER DEFAULT 1,error_message TEXT,
			charged_cost REAL,budget_charged_micros INTEGER,charged_wallet_cost REAL DEFAULT 0,metered_cost REAL DEFAULT 0,standard_cost REAL DEFAULT 0,created_at TEXT DEFAULT '2026-11-29 12:00:00.123456')`);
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
		] as const;
		for (const [id, price, budget, state, settled] of fixtures) {
			const key = id === 'deleted-key' ? null : 'key';
			db.prepare(
				'INSERT INTO api_key_request_logs(id,api_key_id,charged_cost,budget_charged_micros,status) VALUES(?,?,?,?,?)',
			).run(id, key, price, budget, id === 'unknown' ? 'error' : 'success');
			if (state)
				db.prepare('INSERT INTO user_budget_reservations VALUES(?,?,?,?,?)').run(
					id,
					id === 'foreign-owner' ? 'bob' : 'alice',
					id === 'foreign-key' ? 'other-key' : key,
					state,
					settled,
				);
		}
		const raw = {
			prepare: (sql: string) => new Statement(db, sql) as unknown as D1PreparedStatement,
		} as unknown as D1Database;
		const client = { driver: 'd1', raw, drizzle: {} } as D1DatabaseClient;
		const logs = createD1RequestLogsRepository(client),
			analytics = createD1AdminAnalyticsRepository(client);
		const range = { start: '2026-11-29 11:00:00', end: '2026-11-29 13:00:00' };
		const total = (rows: Array<{ charged_cost: number | string }>) =>
			Math.round(rows.reduce((n, row) => n + Number(row.charged_cost), 0) * 1e6);
		for (const [chargeBasis, expected] of [
			[undefined, 509034],
			['settled', 208292],
		] as const) {
			const options = { ...range, ...(chargeBasis ? { chargeBasis } : {}) };
			assert.equal(
				total(await analytics.queryModelAnalytics({ ...options, tag: 'tag', providerId: 'provider', apiKeyId: 'key' })),
				expected - 2,
			);
			assert.equal(
				total(
					await analytics.queryProviderAnalytics({ ...options, tag: 'tag', modelId: 'model', routeGroup: 'default' }),
				),
				expected,
			);
			for (const rows of [
				await analytics.queryUserAnalytics(options),
				await analytics.queryKeyAnalytics({ ...options, userId: 'alice' }),
				await analytics.queryProviderReliability(options),
				await analytics.queryModelProviderReliability(options),
			])
				assert.equal(total(rows), expected);
			const overview = await logs.getDashboardOverview({
				chargeBasis,
				startDate: range.start,
				endDate: range.end,
				previousStart: '2026-11-29 09:00:00',
				previousEnd: range.start,
			});
			assert.equal(Math.round(overview.current.charged * 1e6), expected);
			assert.equal(overview.current.requests, 9);
			assert.equal(overview.previous.requests, 0);
			const summary = await logs.getRequestLogSummary({
				chargeBasis,
				startDate: '2026-11-29T11:00:00Z',
				endDate: '2026-11-29T13:00:00Z',
				groupBy: ['status'],
				limit: 10,
			});
			assert.equal(total(summary), expected);
			const error = summary.find((row) => row.status === 'error')!;
			assert.equal(error.charged_cost, chargeBasis ? '0.008257' : '0.000000');
			assert.equal(error.error_charged_cost, error.charged_cost);
		}
	} finally {
		db.close();
	}
});

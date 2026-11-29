import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import type { D1Database, D1PreparedStatement, D1Result } from '@cloudflare/workers-types';
import type { D1DatabaseClient } from '../storage/database-client';
import { createD1RequestLogsRepository } from './d1/request-logs.impl';
import { createD1AdminAnalyticsRepository } from './d1/admin-analytics.impl';
import { sqliteRequestTimeCondition } from './sqlite-request-time';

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

test('D1 request windows compare UTC instants across stored formats without losing microseconds', async (t) => {
	const db = new DatabaseSync(':memory:');
	try {
		db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, external_system TEXT, email TEXT,
			budget_max REAL DEFAULT 1,budget_spent REAL DEFAULT 0,
			wallet_granted REAL DEFAULT 0,wallet_spent REAL DEFAULT 0);
			INSERT INTO users(id,external_system,email) VALUES('alice','cinaauth','alice@example.invalid');
			CREATE TABLE api_keys(id TEXT PRIMARY KEY,name TEXT,user_id TEXT);
			INSERT INTO api_keys VALUES('key','Key','alice'),('idle','Idle','alice');
			CREATE TABLE providers(id TEXT PRIMARY KEY,name TEXT);
			INSERT INTO providers VALUES('provider','Provider');
			CREATE TABLE model_tags(model_id TEXT,tag TEXT);
			INSERT INTO model_tags VALUES('model','tag');
			CREATE TABLE api_key_request_logs(id TEXT PRIMARY KEY, user_id TEXT DEFAULT 'alice',
			api_key_id TEXT DEFAULT 'key',workspace_id TEXT DEFAULT 'personal:alice',
			user_email TEXT DEFAULT 'alice@example.invalid',model_id TEXT DEFAULT 'model',
			model_name TEXT DEFAULT 'Model',provider_id TEXT DEFAULT 'provider',
			provider_name TEXT DEFAULT 'Provider',route_group TEXT DEFAULT 'default',
			status TEXT DEFAULT 'success',input_tokens INT DEFAULT 1,output_tokens INT DEFAULT 1,
			cache_read_tokens INT DEFAULT 0,cache_write_tokens INT DEFAULT 0,
			reasoning_tokens INT DEFAULT 0,total_tokens INT DEFAULT 2,latency_ms INT DEFAULT 10,
			first_reasoning_token_ms INT,first_token_ms INT DEFAULT 1,stream_duration_ms INT DEFAULT 5,
			upstream_response_ms INT DEFAULT 5,upstream_failover_count INT DEFAULT 0,
			upstream_attempt_count INT DEFAULT 1,error_message TEXT,
			charged_cost REAL,metered_cost REAL DEFAULT 0,standard_cost REAL DEFAULT 0,
			charged_wallet_cost REAL DEFAULT 0,created_at TEXT NOT NULL);
			CREATE INDEX request_time_candidate ON api_key_request_logs(created_at)`);
		const fixtures = [
			['before-start', '2026-11-29 12:00:00.122999', 1],
			['start-sql', '2026-11-29 12:00:00.123000', 2],
			['start-iso', '2026-11-29T12:00:00.123000Z', 3],
			['inside-iso', '2026-11-29T12:00:00.123001Z', 4],
			['inside-offset', '2026-11-29T20:00:00.123999+08:00', 5],
			['before-end', '2026-11-29 12:00:00.123999', 6],
			['end-iso', '2026-11-29T12:00:00.124000Z', 7],
			['end-sql', '2026-11-29 12:00:00.124000', 8],
			['after-end', '2026-11-29T12:00:00.124001Z', 9],
			['invalid', 'not-a-timestamp', 10],
		] as const;
		for (const [id, created, cost] of fixtures)
			db.prepare('INSERT INTO api_key_request_logs(id,created_at,charged_cost) VALUES(?,?,?)').run(id, created, cost);
		const raw = {
			prepare: (sql: string) => new Statement(db, sql) as unknown as D1PreparedStatement,
		} as unknown as D1Database;
		const client = { driver: 'd1', raw, drizzle: {} } as D1DatabaseClient;
		const logs = createD1RequestLogsRepository(client),
			analytics = createD1AdminAnalyticsRepository(client);
		const window = { startDate: '2026-11-29 12:00:00.123000', endDate: '2026-11-29 12:00:00.124000' };
		const scoped = { ...window, userId: 'alice', workspaceId: 'personal:alice', endExclusive: true };
		await t.test('exact normalization retains microseconds and an indexed candidate range', () => {
			const where =
				sqliteRequestTimeCondition('created_at', '>=', 1) + ' AND ' + sqliteRequestTimeCondition('created_at', '<', 2);
			const values = [window.startDate, window.endDate];
			const selected = db.prepare(`SELECT id FROM api_key_request_logs WHERE ${where}`).all(...values);
			assert.deepEqual(
				selected.map((row) => row.id).sort(),
				['start-sql', 'start-iso', 'inside-iso', 'inside-offset', 'before-end'].sort(),
			);
			const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM api_key_request_logs WHERE ${where}`).all(...values);
			assert.ok(
				plan.some((row) => /SEARCH.*request_time_candidate.*created_at>.*created_at</u.test(String(row.detail))),
				JSON.stringify(plan),
			);
		});
		await t.test('dashboard current and previous windows are disjoint at exact boundaries', async () => {
			const data = await logs.getDashboardOverview({
				...window,
				previousStart: '2026-11-29 12:00:00.122000',
				previousEnd: window.startDate,
			});
			assert.equal(data.current.requests, 5);
			assert.equal(data.current.charged, 20);
			assert.equal(data.previous.requests, 1);
			assert.equal(data.previous.charged, 1);
		});
		await t.test('range summary is half-open and retains one-microsecond boundary distinctions', async () => {
			const data = await logs.getRequestStatsByRange(scoped);
			assert.equal(data.totalRequests, 5);
			assert.equal(data.chargedCost, 20);
		});
		await t.test('Activity groups and trend share the same half-open window', async () => {
			for (const dimension of ['model', 'provider', 'apiKey'] as const) {
				const data = await logs.getRequestActivityGroups({ ...scoped, dimension, limit: 10 });
				assert.equal(data[0]!.requestCount, 5);
				assert.equal(data[0]!.chargedCost, 20);
			}
			const data = await logs.queryRequestTimeseries({ ...scoped, granularity: 'hour' });
			assert.equal(data[0]!.requestCount, 5);
			assert.equal(data[0]!.chargedCost, 20);
		});
		await t.test('request summary agrees with the same ISO half-open window', async () => {
			const data = await logs.getRequestLogSummary({
				startDate: '2026-11-29T12:00:00.123Z',
				endDate: '2026-11-29T12:00:00.124Z',
				groupBy: ['provider'],
				limit: 10,
			});
			assert.equal(data[0]!.request_count, 5);
			assert.equal(data[0]!.charged_cost, '20.000000');
		});
		await t.test('legacy list and analytics retain their inclusive end contract across formats', async () => {
			const page = await logs.getRequestLogs({
				...window,
				userId: 'alice',
				workspaceId: 'personal:alice',
				pageSize: 100,
			});
			assert.equal(page.total, 7);
			assert.equal(page.logs.length, 7);
			for (const data of [
				await analytics.queryModelAnalytics({ start: window.startDate, end: window.endDate }),
				await analytics.queryModelAnalytics({
					start: window.startDate,
					end: window.endDate,
					tag: 'tag',
					providerId: 'provider',
					apiKeyId: 'key',
				}),
				await analytics.queryUserAnalytics({ start: window.startDate, end: window.endDate }),
				await analytics.queryProviderAnalytics({
					start: window.startDate,
					end: window.endDate,
					tag: 'tag',
					modelId: 'model',
					routeGroup: 'default',
				}),
				await analytics.queryProviderReliability({ start: window.startDate, end: window.endDate }),
				await analytics.queryModelProviderReliability({ start: window.startDate, end: window.endDate }),
			]) {
				assert.equal(Number(data[0]!.request_count), 7);
				assert.equal(Number(data[0]!.charged_cost), 35);
			}
			const keys = await analytics.queryKeyAnalytics({ start: window.startDate, end: window.endDate, userId: 'alice' });
			assert.equal(Number(keys.find((row) => row.api_key_id === 'key')!.request_count), 7);
			assert.equal(Number(keys.find((row) => row.api_key_id === 'idle')!.request_count), 0);
			const tokens = await logs.queryUserTokenTimeseries({
				...window,
				granularity: 'hour',
				userEmails: ['alice@example.invalid'],
			});
			assert.equal(tokens[0]!.totalTokens, 14);
			assert.equal(await logs.getDistinctActiveUsersCount(scoped), 1);
			assert.equal(
				await logs.getDistinctActiveUsersCount({ ...scoped, startDate: window.endDate, endDate: window.endDate }),
				0,
			);
		});
		await t.test('throughput keeps the current millisecond and includes SQL and ISO rows', async (t) => {
			t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-29T12:00:00.124Z') });
			try {
				const snapshot = await logs.getThroughputLastMinute();
				assert.equal(snapshot.rpm, 8);
				assert.equal(snapshot.tpm, 16);
			} finally {
				t.mock.timers.reset();
			}
		});
		await t.test('time normalization handles midnight offsets, fractions and dates before the epoch', () => {
			for (const [value, start, end, expected] of [
				['2026-11-30T00:00:00.123456+14:00', '2026-11-29T10:00:00.123456Z', '2026-11-29T10:00:00.123457Z', 1],
				['2026-11-28T23:00:00.123456-12:00', '2026-11-29T11:00:00.123456Z', '2026-11-29T11:00:00.123457Z', 1],
				['1969-12-31T23:59:59.999999Z', '1969-12-31T23:59:59.999999Z', '1970-01-01T00:00:00Z', 1],
				['2026-11-29', '2026-11-29T00:00:00Z', '2026-11-29T00:00:00.000001Z', 1],
				['2026-11-29T12:00:00.123999999Z', window.startDate, window.endDate, 1],
				['2026-11-29T12:00:00.124000Z', window.startDate, window.endDate, 0],
				['1795930000', window.startDate, window.endDate, 0],
			] as const) {
				const where =
					sqliteRequestTimeCondition('created_at', '>=', 1) +
					' AND ' +
					sqliteRequestTimeCondition('created_at', '<', 2);
				const row = db
					.prepare(`SELECT COUNT(*) AS n FROM (SELECT ?3 AS created_at) WHERE ${where}`)
					.get(start, end, value);
				assert.equal(row!.n, expected, value);
			}
		});
	} finally {
		db.close();
	}
});

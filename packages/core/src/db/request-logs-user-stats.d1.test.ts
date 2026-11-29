import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import type { D1Database, D1PreparedStatement, D1Result } from '@cloudflare/workers-types';
import type { D1DatabaseClient } from '../storage/database-client';
import { createD1RequestLogsRepository } from './d1/request-logs.impl';

class SqliteD1Statement {
	constructor(
		private readonly database: DatabaseSync,
		private readonly sql: string,
		private readonly values: SQLInputValue[] = [],
	) {}

	bind(...values: SQLInputValue[]): D1PreparedStatement {
		return new SqliteD1Statement(this.database, this.sql, values) as unknown as D1PreparedStatement;
	}

	first<T>(): T | null {
		return (this.database.prepare(this.sql).get(...this.values) ?? null) as T | null;
	}

	all<T>(): D1Result<T> {
		return {
			success: true,
			results: this.database.prepare(this.sql).all(...this.values) as T[],
			meta: {},
		} as D1Result<T>;
	}
}

function requestLogsRepository(database: DatabaseSync) {
	const raw = {
		prepare(sql: string): D1PreparedStatement {
			return new SqliteD1Statement(database, sql) as unknown as D1PreparedStatement;
		},
	} as unknown as D1Database;
	const client = {
		driver: 'd1',
		raw,
		drizzle: {} as D1DatabaseClient['drizzle'],
	} satisfies D1DatabaseClient;
	return createD1RequestLogsRepository(client);
}

test('Activity settled charges reconcile terminal reservations, legacy logs and tenant filters', async () => {
	const db = new DatabaseSync(':memory:');
	try {
		db.exec(`
			CREATE TABLE users(id TEXT PRIMARY KEY, external_system TEXT);
			INSERT INTO users VALUES ('alice','cinaauth'),('bob','cinaauth');
			CREATE TABLE api_key_request_logs(
				id TEXT PRIMARY KEY, user_id TEXT, api_key_id TEXT, workspace_id TEXT,
				model_id TEXT, model_name TEXT, provider_name TEXT, status TEXT,
				input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
				cache_read_tokens INTEGER DEFAULT 0, cache_write_tokens INTEGER DEFAULT 0,
				total_tokens INTEGER DEFAULT 0, latency_ms INTEGER DEFAULT 1,
				charged_cost REAL, budget_charged_micros INTEGER, charged_wallet_cost REAL,
				metered_cost REAL DEFAULT 0, standard_cost REAL DEFAULT 0, created_at TEXT
			);
			CREATE TABLE user_budget_reservations(
				request_id TEXT PRIMARY KEY, user_id TEXT, api_key_id TEXT,
				state TEXT, settled_micros INTEGER
			);
		`);
		const fixtures = [
			['known', 0.25, 250000, 'settled', 250000],
			['unknown', 0, 0, 'expired', 600000],
			['late-actual', 0.1, 100000, 'expired', 100000],
			['unbilled', 0.3, 0, null, null],
			['legacy', 0.2, null, null, null],
			['foreign-reservation', 0.05, 50000, 'expired', 9000000],
			['pending', 0.07, 70000, 'dispatched', 0],
			['micro-units', 0.00002, 20, 'settled', 20],
			['legacy-submicro', 0.00000001, null, null, null],
		] as const;
		for (const [id, priced, budget, state, settled] of fixtures) {
			db.prepare(`INSERT INTO api_key_request_logs(id,user_id,api_key_id,workspace_id,
				model_id,model_name,provider_name,status,charged_cost,budget_charged_micros,
				charged_wallet_cost,created_at) VALUES(?, 'alice','key','personal:alice',
				'model','Model','Provider',?,?,?,?, '2026-08-30T00:00:00.000Z')`)
				.run(id, id === 'unknown' ? 'error' : 'success', priced, budget, 0);
			if (state) db.prepare('INSERT INTO user_budget_reservations VALUES(?,?,?,?,?)')
				.run(id, id === 'foreign-reservation' ? 'bob' : 'alice', 'key', state, settled);
		}
		db.exec(`INSERT INTO api_key_request_logs(id,user_id,api_key_id,workspace_id,model_id,
			model_name,provider_name,status,charged_cost,budget_charged_micros,created_at) VALUES
			('foreign-user','bob','bob-key','personal:alice','private','Private','Private','success',4,4000000,'2026-08-30T00:00:00.000Z'),
			('foreign-workspace','alice','key','organization:other','private','Private','Private','success',8,8000000,'2026-08-30T00:00:00.000Z');`);
		const repo = requestLogsRepository(db);
		const options = { userId: 'alice', workspaceId: 'personal:alice',
			startDate: '2026-08-29T00:00:00.000Z', endDate: '2026-08-31T00:00:00.000Z' };
		const before = await repo.getRequestStatsByRange(options);
		assert.equal(before.chargedCost, 0.97002);
		const query = { ...options, chargeBasis: 'settled' as const };
		assert.equal((await repo.getRequestStatsByRange(query)).chargedCost, 1.27002);
		assert.equal((await repo.getRequestStatsByRange({ ...query, status: 'error' })).chargedCost, 0.6);
		const logs = await repo.getRequestLogs({ ...query, pageSize: 100 });
		assert.equal(logs.total, 9);
		assert.equal(logs.logs.find(row => row.id === 'unknown')!.charged_cost, 0);
		assert.deepEqual(Object.fromEntries(logs.logs.map(row => [row.id, row.settled_charged_cost])), {
			known: 0.25, unknown: 0.6, 'late-actual': 0.1, unbilled: 0, legacy: 0.2,
			'foreign-reservation': 0.05, pending: 0.07,
			'micro-units': 0.00002, 'legacy-submicro': 0.00000001,
		});
		for (const dimension of ['model', 'apiKey', 'provider'] as const) {
			const groups = await repo.getRequestActivityGroups({ ...query, dimension, limit: 10 });
			assert.equal(groups.length, 1); assert.equal(groups[0]!.chargedCost, 1.27002);
		}
		const timeline = await repo.queryRequestTimeseries({ ...query, granularity: 'hour' });
		assert.equal(timeline.length, 1); assert.equal(timeline[0]!.chargedCost, 1.27002);
		assert.equal(Object.hasOwn((await repo.getRequestLogs(options)).logs[0]!, 'settled_charged_cost'), false);
	} finally { db.close(); }
});

test('D1 request logs and range stats enforce user and Workspace boundaries together', async () => {
	const database = new DatabaseSync(':memory:');
	try {
		database.exec(`
			CREATE TABLE users (id TEXT PRIMARY KEY, external_system TEXT);
			INSERT INTO users VALUES ('user-1', 'cinaauth'), ('user-2', 'cinaauth');
			CREATE TABLE api_keys (
				id TEXT PRIMARY KEY,
				workspace_id TEXT NOT NULL
			);
			INSERT INTO api_keys VALUES
				('key-user-1-personal', 'personal:user-1'),
				('key-user-1-org', 'organization:org-1'),
				('key-user-2-org', 'organization:org-1');
			CREATE TABLE api_key_request_logs (
				id TEXT PRIMARY KEY,
				user_id TEXT,
				api_key_id TEXT,
				workspace_id TEXT,
				model_id TEXT,
				model_name TEXT,
				provider_name TEXT,
				status TEXT NOT NULL,
				input_tokens INTEGER NOT NULL,
				output_tokens INTEGER NOT NULL,
				cache_read_tokens INTEGER NOT NULL,
				cache_write_tokens INTEGER NOT NULL,
				total_tokens INTEGER NOT NULL,
				latency_ms INTEGER,
				charged_cost REAL NOT NULL,
				metered_cost REAL NOT NULL,
				standard_cost REAL NOT NULL,
				created_at TEXT NOT NULL
			);
			INSERT INTO api_key_request_logs VALUES
				('request-user-1-personal', 'user-1', 'key-user-1-personal', 'personal:user-1', 'deepseek/deepseek-chat', 'DeepSeek Chat', 'DeepSeek', 'success', 10, 5, 2, 1, 15, 120, 0.25, 0.2, 0.3, '2026-08-30T00:00:00.000Z'),
				('request-user-1-org', 'user-1', 'key-user-1-org', 'organization:org-1', 'deepseek/deepseek-chat', 'DeepSeek Chat', 'DeepSeek', 'success', 20, 10, 0, 0, 30, 200, 0.5, 0.4, 0.6, '2026-08-30T00:00:30.000Z'),
				('request-user-2', 'user-2', 'key-user-2-org', 'organization:org-1', 'private/model', 'Private Model', 'Private Provider', 'error', 1000, 500, 0, 0, 1500, 999, 7.0, 6.0, 8.0, '2026-08-30T00:01:00.000Z');
		`);

		const stats = await requestLogsRepository(database).getRequestStatsByRange({
			startDate: '2026-08-29T00:00:00.000Z',
			endDate: '2026-08-31T00:00:00.000Z',
			userId: 'user-1',
			workspaceId: 'personal:user-1',
		});

		assert.deepEqual(stats, {
			totalRequests: 1,
			errorCount: 0,
			successCount: 1,
			chargedCost: 0.25,
			meteredCost: 0.2,
			standardCost: 0.3,
			inputTokens: 10,
			outputTokens: 5,
			cacheReadTokens: 2,
			cacheWriteTokens: 1,
			totalTokens: 15,
			avgLatencyMs: 120,
		});

		const filteredStats = await requestLogsRepository(database).getRequestStatsByRange({
			startDate: '2026-08-29T00:00:00.000Z',
			endDate: '2026-08-31T00:00:00.000Z',
			userId: 'user-1',
			workspaceId: 'personal:user-1',
			apiKeyId: 'key-user-1-personal',
			modelId: 'deepseek/deepseek-chat',
			providerName: 'DeepSeek',
			status: 'success',
		});
		assert.equal(filteredStats.totalRequests, 1);
		assert.equal(filteredStats.chargedCost, 0.25);

		const modelGroups = await requestLogsRepository(database).getRequestActivityGroups({
			startDate: '2026-08-29T00:00:00.000Z',
			endDate: '2026-08-31T00:00:00.000Z',
			userId: 'user-1',
			workspaceId: 'personal:user-1',
			dimension: 'model',
			limit: 10,
		});
		assert.deepEqual(modelGroups, [{
			id: 'deepseek/deepseek-chat',
			name: 'DeepSeek Chat',
			requestCount: 1,
			successCount: 1,
			errorCount: 0,
			totalTokens: 15,
			chargedCost: 0.25,
		}]);

		const keyGroups = await requestLogsRepository(database).getRequestActivityGroups({
			startDate: '2026-08-29T00:00:00.000Z',
			endDate: '2026-08-31T00:00:00.000Z',
			userId: 'user-1',
			workspaceId: 'organization:org-1',
			dimension: 'apiKey',
			limit: 10,
		});
		assert.deepEqual(keyGroups, [{
			id: 'key-user-1-org',
			name: null,
			requestCount: 1,
			successCount: 1,
			errorCount: 0,
			totalTokens: 30,
			chargedCost: 0.5,
		}]);

		const providerGroups = await requestLogsRepository(database).getRequestActivityGroups({
			startDate: '2026-08-29T00:00:00.000Z',
			endDate: '2026-08-31T00:00:00.000Z',
			userId: 'user-1',
			workspaceId: 'organization:org-1',
			dimension: 'provider',
			limit: 10,
		});
		assert.deepEqual(providerGroups, [{
			id: 'DeepSeek',
			name: null,
			requestCount: 1,
			successCount: 1,
			errorCount: 0,
			totalTokens: 30,
			chargedCost: 0.5,
		}]);

		const timeline = await requestLogsRepository(database).queryRequestTimeseries({
			startDate: '2026-08-29T00:00:00.000Z',
			endDate: '2026-08-31T00:00:00.000Z',
			endExclusive: true,
			granularity: 'day',
			userId: 'user-1',
			workspaceId: 'organization:org-1',
			providerName: 'DeepSeek',
		});
		assert.deepEqual(timeline, [{
			bucket: '2026-08-30',
			requestCount: 1,
			inputTokens: 20,
			outputTokens: 10,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalTokens: 30,
			chargedCost: 0.5,
			avgLatencyMs: 200,
		}]);

		const logs = await requestLogsRepository(database).getRequestLogs({
			page: 1,
			pageSize: 20,
			userId: 'user-1',
			workspaceId: 'organization:org-1',
			providerName: 'DeepSeek',
		});
		assert.equal(logs.total, 1);
		assert.deepEqual(logs.logs.map((row) => row.id), ['request-user-1-org']);
	} finally {
		database.close();
	}
});

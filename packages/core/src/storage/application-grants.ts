import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requestChargeSql } from '../db/request-charge-sql';
import { sqlitePlaceholdersToPg as postgres } from '../db/shared/sql-placeholders';
import { hashLookupKey } from '../lib/key-hash';
import type { GatewayDatabaseClient } from './database-client';

const LINK_MS = 5 * 60_000;
const GRANT_MS = 30 * 24 * 60 * 60_000;

/** An origin and a pseudonymous identity asserted exclusively by the authenticated consumer. */
export interface GrantConsumer {
	origin: string;
	principal: string;
}

/** Identity established independently by the portal, never supplied by the consumer. */
export interface GrantOwner {
	userId: string;
	subject: string;
	workspaceId: string;
}

interface GrantRow {
	id: string;
	consumer_origin: string;
	consumer_subject: string;
	user_id: string | null;
	workspace_id: string | null;
	subject_hash: string | null;
	billing_key_id: string | null;
	chat_enabled: number;
	status: 'pending' | 'approved' | 'active' | 'revoked';
	expires_at: string | number;
}

const projection =
	'id, consumer_origin, consumer_subject, user_id, workspace_id, subject_hash, billing_key_id, chat_enabled, status, expires_at';
type Value = string | number | null;

// Statements and identifiers are internal constants. Only parameter markers differ by dialect.
function statements(client: GatewayDatabaseClient) {
	const table = client.driver === 'postgres' ? 'cinatoken_gateway.application_grants' : 'application_grants';
	return {
		table,
		async read(where: string, values: Value[]) {
			const sql = 'SELECT ' + projection + ' FROM ' + table + ' WHERE ' + where;
			switch (client.driver) {
				case 'd1':
					return (
						await client.raw
							.prepare(sql)
							.bind(...values)
							.all<GrantRow>()
					).results;
				case 'postgres':
					return await client.raw.unsafe<GrantRow[]>(postgres(sql), values);
				case 'mysql':
					return (await client.raw.execute<(GrantRow & RowDataPacket)[]>(sql, values))[0];
			}
		},
		async write(sql: string, values: Value[]) {
			switch (client.driver) {
				case 'd1':
					return (
						(
							await client.raw
								.prepare(sql)
								.bind(...values)
								.run()
						).meta.changes === 1
					);
				case 'postgres':
					return (await client.raw.unsafe(postgres(sql) + ' RETURNING id', values)).length === 1;
				case 'mysql':
					return (await client.raw.execute<ResultSetHeader>(sql, values))[0].affectedRows === 1;
			}
		},
	};
}

async function slot({ origin, principal }: GrantConsumer) {
	if (
		!/^https:\/\//.test(origin) ||
		origin.length > 255 ||
		new URL(origin).origin !== origin ||
		!/^[a-f0-9]{64}$/.test(principal)
	)
		throw new TypeError('Invalid grant consumer');
	return (await hashLookupKey(JSON.stringify(['application-grant-v1', origin, principal]))).slice(7);
}

function summary(row: GrantRow) {
	return {
		id: row.id,
		origin: row.consumer_origin,
		workspaceId: row.workspace_id,
		status: row.status,
		chat: row.chat_enabled === 1,
		expiresAt: Number(row.expires_at),
	};
}

/** Each transition is one conditional write. No browser credential is stored in cleartext. */
export function applicationGrants(client: GatewayDatabaseClient) {
	const { table, read, write } = statements(client);
	const revoke = `UPDATE ${table} SET status='revoked', live_slot=NULL, revoked_at=?, confirmation_hash=NULL`;
	return {
		async begin(consumer: GrantConsumer, now = Date.now()) {
			const key = await slot(consumer);
			await write(revoke + ' WHERE live_slot=? AND expires_at<=?', [now, key, now]);
			const id = crypto.randomUUID();
			const conflict =
				client.driver === 'mysql' ? 'ON DUPLICATE KEY UPDATE id=id' : 'ON CONFLICT(live_slot) DO NOTHING';
			await write(
				`INSERT INTO ${table}
				(id, consumer_origin, consumer_subject, live_slot, status, created_at, expires_at)
				VALUES (?,?,?,?,'pending',?,?) ${conflict}`,
				[id, consumer.origin, consumer.principal, key, now, now + LINK_MS],
			);
			const [row] = await read('live_slot=? AND expires_at>?', [key, now]);
			return row ? summary(row) : null;
		},
		async inspect(origin: string, id: string, now = Date.now()) {
			const [row] = await read("id=? AND consumer_origin=? AND status='pending' AND expires_at>?", [
				id,
				origin,
				now,
			]);
			return row ? summary(row) : null;
		},
		async approve(origin: string, id: string, owner: GrantOwner, billingKeyId: string | null, now = Date.now()) {
			const confirmation = crypto.randomUUID();
			const ok = await write(
				`UPDATE ${table} SET status='approved', user_id=?, workspace_id=?,
				subject_hash=?, billing_key_id=?, chat_enabled=?, confirmation_hash=?
				WHERE id=? AND consumer_origin=? AND status='pending' AND expires_at>?`,
				[
					owner.userId,
					owner.workspaceId,
					await hashLookupKey(owner.subject),
					billingKeyId,
					billingKeyId ? 1 : 0,
					await hashLookupKey(confirmation),
					id,
					origin,
					now,
				],
			);
			return ok ? confirmation : null;
		},
		async complete(consumer: GrantConsumer, id: string, confirmation: string, now = Date.now()) {
			return write(
				`UPDATE ${table} SET status='active', confirmation_hash=NULL, expires_at=?
				WHERE id=? AND live_slot=? AND confirmation_hash=? AND status='approved' AND expires_at>?`,
				[now + GRANT_MS, id, await slot(consumer), await hashLookupKey(confirmation), now],
			);
		},
		async current(consumer: GrantConsumer, now = Date.now()) {
			const [row] = await read('live_slot=? AND expires_at>?', [await slot(consumer), now]);
			if (!row || row.consumer_origin !== consumer.origin || row.consumer_subject !== consumer.principal)
				return null;
			return {
				...summary(row),
				userId: row.user_id,
				billingKeyId: row.billing_key_id,
				subjectHash: row.subject_hash,
			};
		},
		/** The gateway rechecks the exact key, subject, workspace, expiry and revocation before dispatch. */
		async billingHash(consumer: GrantConsumer, id: string, now = Date.now()) {
			const keys = client.driver === 'postgres' ? 'cinatoken_gateway.api_keys' : 'api_keys';
			const sql = `SELECT k.key_hash FROM ${table} g JOIN ${keys} k ON k.id=g.billing_key_id
				AND k.user_id=g.user_id AND k.workspace_id=g.workspace_id
				WHERE g.live_slot=? AND g.id=? AND g.status='active' AND g.chat_enabled=1 AND g.expires_at>?
				AND k.status='active'`;
			const values = [await slot(consumer), id, now];
			type Row = { key_hash: string | null };
			switch (client.driver) {
				case 'd1':
					return (
						await client.raw
							.prepare(sql)
							.bind(...values)
							.first<Row>()
					)?.key_hash;
				case 'postgres':
					return (await client.raw.unsafe<Row[]>(postgres(sql), values))[0]?.key_hash;
				case 'mysql':
					return (await client.raw.execute<(Row & RowDataPacket)[]>(sql, values))[0][0]?.key_hash;
			}
		},
		/** One claim per upstream model request. Never retry an ambiguous dispatch. */
		async claim(consumer: GrantConsumer, id: string, operation: string, now = Date.now()) {
			const requests =
				client.driver === 'postgres' ? 'cinatoken_gateway.application_requests' : 'application_requests';
			const insert = client.driver === 'mysql' ? 'INSERT IGNORE' : 'INSERT';
			const conflict = client.driver === 'mysql' ? '' : ' ON CONFLICT(id) DO NOTHING';
			return write(
				`${insert} INTO ${requests} (id,grant_id,created_at)
				SELECT ?,id,? FROM ${table} WHERE live_slot=? AND id=? AND status='active'
				AND chat_enabled=1 AND expires_at>?${conflict}`,
				[operation, now, await slot(consumer), id, now],
			);
		},
		/** One settled amount, accessible only through the exact grant that made the request. */
		async receipt(consumer: GrantConsumer, id: string, operation: string, now = Date.now()) {
			const schema = client.driver === 'postgres' ? 'cinatoken_gateway.' : '';
			const charge = requestChargeSql('settled', 'rl').replace(
				'FROM user_budget_reservations',
				'FROM ' + schema + 'user_budget_reservations',
			);
			const sql = `SELECT ${charge} AS amount FROM ${schema}application_requests r
				JOIN ${table} g ON g.id=r.grant_id
				JOIN ${schema}api_key_request_logs rl ON rl.id=? AND rl.user_id=g.user_id
					AND rl.workspace_id=g.workspace_id AND rl.api_key_id=g.billing_key_id
				WHERE r.id=? AND g.id=? AND g.live_slot=? AND g.status='active' AND g.expires_at>?`;
			const values = ['gen-' + operation, operation, id, await slot(consumer), now];
			type Row = { amount: string | number | null };
			let row: Row | null | undefined;
			switch (client.driver) {
				case 'd1':
					row = await client.raw
						.prepare(sql)
						.bind(...values)
						.first<Row>();
					break;
				case 'postgres':
					row = (await client.raw.unsafe<Row[]>(postgres(sql), values))[0];
					break;
				case 'mysql':
					row = (await client.raw.execute<(Row & RowDataPacket)[]>(sql, values))[0][0];
					break;
			}
			if (row?.amount == null) return null;
			const value = Number(row.amount);
			if (!Number.isFinite(value) || value < 0) throw new TypeError('Invalid settlement');
			return value.toFixed(6);
		},
		async list(owner: GrantOwner, now = Date.now()) {
			const rows = await read(
				`user_id=? AND workspace_id=? AND subject_hash=? AND expires_at>?
				AND status IN ('active','approved') ORDER BY created_at DESC`,
				[owner.userId, owner.workspaceId, await hashLookupKey(owner.subject), now],
			);
			return rows.map(summary);
		},
		async disconnect(consumer: GrantConsumer, id: string, now = Date.now()) {
			return write(revoke + ' WHERE id=? AND live_slot=?', [now, id, await slot(consumer)]);
		},
		async revoke(owner: GrantOwner, id: string, now = Date.now()) {
			return write(
				revoke +
					" WHERE id=? AND user_id=? AND workspace_id=? AND subject_hash=? AND status IN ('approved','active')",
				[now, id, owner.userId, owner.workspaceId, await hashLookupKey(owner.subject)],
			);
		},
	};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSlotD1Engine } from '../test-support/byok-slots-d1-engine.mjs';
import { createFinancialEngine } from '../test-support/postgres-financial-engine.mjs';
import { applicationGrants } from './application-grants.ts';

const consumer = { origin: 'https://seek.example', principal: 'a'.repeat(64) };
const other = { ...consumer, principal: 'b'.repeat(64) };
const owner = { userId: 'user', workspaceId: 'workspace', subject: 'CaseSensitive' };
const now = 1780000000000;
for (const driver of ['d1', 'postgres'])
	test(driver + ' grants require two independent identities and one-use confirmation', async (t) => {
		process.env.GATEWAY_PGLITE_MODULE ??= fileURLToPath(import.meta.resolve('@electric-sql/pglite'));
		const f = driver === 'd1' ? createSlotD1Engine() : await createFinancialEngine();
		t.after(() => (driver === 'd1' ? f.db.close() : f.pg.close()));
		if (driver === 'd1')
			f.db.exec(readFileSync(new URL('../../migrations-d1/0095_application_grants.sql', import.meta.url), 'utf8'));
		const grants = applicationGrants(f.client);
		const { id } = await grants.begin(consumer, now);
		assert.equal((await grants.begin(consumer, now + 1)).id, id);
		assert.equal(await grants.current(other, now), null);
		assert.equal(await grants.inspect('https://other.example', id, now), null);
		assert.equal((await grants.inspect(consumer.origin, id, now)).status, 'pending');
		const keyId = crypto.randomUUID();
		const code = await grants.approve(consumer.origin, id, owner, keyId, now);
		assert.ok(code);
		assert.equal(await grants.approve(consumer.origin, id, owner, null, now), null);
		assert.equal(await grants.complete(other, id, code, now), false);
		assert.equal(await grants.complete(consumer, id, crypto.randomUUID(), now), false);
		assert.equal(await grants.complete(consumer, id, code, now), true);
		assert.equal(await grants.complete(consumer, id, code, now), false);
		const active = await grants.current(consumer, now);
		assert.equal(active.status, 'active');
		assert.equal(active.chat, true);
		const op = crypto.randomUUID();
		assert.equal(await grants.claim(other, id, op, now), false);
		assert.equal(await grants.claim(consumer, id, op, now), true);
		assert.equal(await grants.claim(consumer, id, op, now), false);
		if (driver === 'postgres') {
			await f.reset('pg_temp, public, cinatoken_gateway');
			const keyHash = 'sha256:' + '1'.repeat(64);
			await f.pg.query(
				"INSERT INTO cinatoken_gateway.api_keys(id,key,key_hash,user_id,workspace_id) VALUES($1,'hashref:fixture',$2,'user','workspace')",
				[keyId, keyHash],
			);
			assert.equal(await grants.billingHash(consumer, id, now), keyHash);
			await f.pg.query(
				"INSERT INTO cinatoken_gateway.api_key_request_logs(id,user_id,workspace_id,api_key_id,charged_cost,budget_charged_micros) VALUES($1,'user','workspace',$2,3,7)",
				['gen-' + op, keyId],
			);
			assert.equal(await grants.receipt(consumer, id, op, now), '0.000007');
		}
		assert.equal(active.workspaceId, owner.workspaceId);
		assert.equal((await grants.list(owner, now)).length, 1);
		assert.equal(await grants.disconnect(other, id, now), false);
		for (const change of [{ subject: 'casesensitive' }, { workspaceId: 'other' }, { userId: 'other' }]) {
			assert.deepEqual([...(await grants.list({ ...owner, ...change }, now))], []);
			assert.equal(await grants.revoke({ ...owner, ...change }, id, now), false);
		}
		assert.equal(await grants.revoke(owner, id, now), true);
		assert.equal(await grants.current(consumer, now), null);
		const next = await grants.begin(consumer, now);
		assert.notEqual(next.id, id);
		assert.equal(await grants.approve(consumer.origin, next.id, owner, null, next.expiresAt), null);
		const last = await grants.begin(consumer, next.expiresAt);
		assert.notEqual(last.id, next.id);
		assert.equal(await grants.disconnect(consumer, id, next.expiresAt), false);
		assert.equal(await grants.disconnect(consumer, last.id, next.expiresAt), true);
		await assert.rejects(grants.begin({ ...consumer, origin: 'http://seek.example' }));
	});

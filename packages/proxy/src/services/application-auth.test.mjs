import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { createSqliteD1 } from '../test-support/sqlite-d1.ts';
import {
	applicationGrants,
	createKey,
	createD1DatabaseClient,
	resolveWorkspaceContextForSubject,
} from '@octafuse/core';
import { createD1Repositories } from '../../../core/src/storage/repositories-d1.ts';
import { requireApiKey } from '../middleware/auth.ts';
import { assignGenerationId } from '../middleware/generation-id.ts';

test('paid chat proof inherits the real billing key and can dispatch only once', async (t) => {
	const { sqlite, binding } = createSqliteD1();
	t.after(() => sqlite.close());
	const repos = createD1Repositories(createD1DatabaseClient(binding));
	const userId = crypto.randomUUID(),
		subject = 'subject';
	sqlite
		.prepare("INSERT INTO users(id,email,external_system,external_user_id,budget_max) VALUES(?,?,'cinaauth',?,10)")
		.run(userId, 'qa@example.invalid', subject);
	const { currentWorkspace: workspace } = await resolveWorkspaceContextForSubject(repos.client, {
		userId,
		subject,
	});
	const owner = { userId, subject, workspaceId: workspace.id };
	const { key_id: keyId } = await createKey(repos, {
		user_id: userId,
		workspace_id: workspace.id,
		limit_micros: 2000000,
	});
	const secret = crypto.randomUUID(),
		origin = 'https://seek.example';
	const consumer = { origin, principal: 'a'.repeat(64) };
	const grants = applicationGrants(repos.client);
	const { id } = await grants.begin(consumer);
	const confirmation = await grants.approve(origin, id, owner, keyId);
	assert.ok(await grants.complete(consumer, id, confirmation));
	const env = { CINASEEK_ORIGIN: origin, CINASEEK_INFERENCE_SECRET: secret, CINASEEK_CHAT_ENABLED: 'true' };
	const app = new Hono();
	app.use('*', async (c, next) => {
		c.set('repositories', repos);
		await next();
	});
	app.use('*', requireApiKey, assignGenerationId);
	let count = 0;
	app.all('*', (c) => {
		const key = c.get('apiKey');
		assert.equal(key.keyId, keyId);
		assert.equal(key.workspaceId, workspace.id);
		assert.equal(key.userId, userId);
		count++;
		return c.json({ ok: true });
	});
	const chat = '/v1/chat/completions';
	const operation = crypto.randomUUID();
	function call({
		path = chat,
		method = 'POST',
		op = operation,
		time = Date.now(),
		principal = consumer.principal,
		signing = secret,
		header,
		settings = env,
	} = {}) {
		const msg = JSON.stringify(['csk1', origin, method, path, principal, id, op, String(time)]);
		const proof = ['csk1', principal, id, op, time, createHmac('sha256', signing).update(msg).digest('hex')].join(
			'.',
		);
		return app.request(path, { method, headers: { Authorization: 'Bearer ' + (header ?? proof) } }, settings);
	}
	for (const invalid of [
		{ path: '/v1/images/generations' },
		{ method: 'GET' },
		{ time: 1 },
		{ principal: 'b'.repeat(64) },
		{ settings: {} },
		{ signing: 'wrong' },
		{ header: 'oat_disabled' },
	])
		assert.ok(!(await call(invalid)).ok);
	assert.equal(count, 0);
	assert.equal((await call({ method: 'GET', path: '/v1/models' })).status, 200);
	const sent = await call();
	assert.equal(sent.status, 200);
	assert.equal(sent.headers.get('X-Generation-Id'), 'gen-' + operation);
	assert.equal((await call()).status, 401);
	assert.equal(await grants.receipt(consumer, id, operation), null);
	sqlite
		.prepare(
			"INSERT INTO api_key_request_logs(id,user_id,workspace_id,api_key_id,model_id,status,charged_cost,budget_charged_micros) VALUES(?,?,?,?,?,'success',9,123)",
		)
		.run('gen-' + operation, userId, workspace.id, keyId, 'text');
	assert.equal(await grants.receipt(consumer, id, operation), '0.000123');
	assert.equal(await grants.receipt({ ...consumer, principal: 'b'.repeat(64) }, id, operation), null);
	sqlite.prepare("UPDATE api_keys SET status='disabled' WHERE id=?").run(keyId);
	assert.equal((await call({ op: crypto.randomUUID() })).status, 401);
	sqlite.prepare("UPDATE api_keys SET status='active' WHERE id=?").run(keyId);
	assert.ok(await grants.revoke(owner, id));
	assert.equal(await grants.receipt(consumer, id, operation), null);
	assert.equal((await call({ op: crypto.randomUUID() })).status, 401);
	assert.equal(count, 2);
});

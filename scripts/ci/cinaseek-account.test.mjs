import test from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteD1 } from '../../packages/proxy/src/test-support/sqlite-d1.ts';
import service from '../../packages/admin/app/api/integrations/cinaseek/v1/route.ts';
import portal from '../../packages/admin/lib/user-app.ts';

const origin = 'https://seek.example';
const principal = 'a'.repeat(64);
const secret = crypto.randomUUID();
const userId = 'test-user';
const subject = 'case-sensitive';

test('private service and portal require both sessions, scope and live membership', async (t) => {
	const { sqlite, binding } = createSqliteD1();
	t.after(() => sqlite.close());
	sqlite
		.prepare(
			"INSERT INTO users(id,email,external_system,external_user_id,wallet_granted,wallet_spent) VALUES(?,?,'cinaauth',?,20,3)",
		)
		.run(userId, 'qa@example.invalid', subject);
	const env = {
		DB: binding,
		SHARED_KEY_ENCRYPTION_SECRET: crypto.randomUUID(),
		CINASEEK_ORIGIN: origin,
		CINASEEK_SERVICE_SECRET: secret,
	};
	const native = (query = '') =>
		service.GET(Object.assign(new Request('https://token.example/api/integrations/cinaseek/v1' + query), { env }));
	assert.equal(native().headers.get('location'), origin + '/token/account');
	assert.equal(native('?return=https://invalid.example').status, 404);
	const invoke = (action, data = {}, headers = {}) =>
		service.POST(
			Object.assign(
				new Request('https://token.example/api/integrations/cinaseek/v1', {
					method: 'POST',
					headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json', ...headers },
					body: JSON.stringify({ action, origin, principal, ...data }),
				}),
				{ env },
			),
		);
	const browser = (body, headers = {}, search = '') =>
		portal
			.createUserApp()
			.request(
				'/user/cinaseek' + search,
				body
					? {
							method: 'POST',
							headers: { 'content-type': 'application/json', ...headers },
							body: JSON.stringify(body),
						}
					: {},
				{
					...env,
					USER_PRINCIPAL: { userId, subject, email: 'qa@example.invalid', capabilities: ['gateway_keys.manage'] },
				},
			);
	for (const h of [{ cookie: 's=a' }, { origin }, { authorization: 'Bearer wrong' }])
		assert.equal((await invoke('start', {}, h)).status, 401);
	assert.equal((await invoke('start', { origin: 'https://other.example' })).status, 400);
	assert.equal((await invoke('start', { note: 'z'.repeat(4096) })).status, 400);
	const first = await invoke('status');
	assert.equal(first.status, 200);
	assert.deepEqual(await first.json(), { status: 'unlinked' });
	const { transaction: id } = await (await invoke('start')).json();
	const review = await (await browser(null, {}, '?transaction=' + id)).json();
	assert.equal(review.pending.id, id);
	assert.equal(review.canChat, false);
	const headers = {
		'X-CinaToken-Expected-User-Id': userId,
		'X-CinaToken-Workspace': encodeURIComponent(review.workspaceId),
	};
	const approve = { action: 'approve', id, chat: false };
	assert.equal((await browser(approve)).status, 428);
	assert.equal((await browser(approve, { ...headers, 'X-CinaToken-Workspace': 'other' })).status, 409);
	assert.equal((await browser(approve, { ...headers, 'X-CinaToken-Expected-User-Id': 'other' })).status, 409);
	assert.equal((await browser({ ...approve, chat: true }, headers)).status, 409);
	const { confirmation } = await (await browser(approve, headers)).json();
	assert.ok(confirmation);
	assert.equal((await invoke('complete', { id, confirmation, principal: 'b'.repeat(64) })).status, 409);
	assert.equal((await invoke('complete', { id, confirmation })).status, 200);
	assert.equal((await invoke('complete', { id, confirmation })).status, 409);
	const active = await (await invoke('status')).json();
	assert.equal(active.status, 'active');
	assert.equal(active.wallet, '17.000000');
	assert.equal(active.chat, false);
	for (const field of ['userId', 'principal', 'confirmation', 'email', 'subject', 'workspaceId'])
		assert.ok(!(field in active));
	const receipt = await (await invoke('receipt', { id, operation: crypto.randomUUID() })).json();
	assert.equal(receipt.basis, 'settled');
	assert.equal(receipt.amount, null);
	const usage = await (await invoke('usage', { id })).json();
	assert.equal(usage.basis, 'settled');
	assert.deepEqual(usage.logs, []);
	sqlite.prepare("UPDATE users SET external_user_id='changed' WHERE id=?").run(userId);
	assert.equal((await (await invoke('status')).json()).status, 'unavailable');
	assert.equal((await invoke('usage', { id })).status, 409);
	sqlite.prepare('UPDATE users SET external_user_id=? WHERE id=?').run(subject, userId);
	assert.equal((await browser({ action: 'revoke', id }, headers)).status, 200);
	assert.equal((await invoke('usage', { id })).status, 409);
	assert.equal((await (await invoke('status')).json()).status, 'unlinked');
	env.CINASEEK_CHAT_ENABLED = 'true';
	const next = (await (await invoke('start')).json()).transaction;
	const approval = { action: 'approve', id: next, chat: true };
	assert.equal((await browser(approval, headers)).status, 400);
	assert.equal((await browser({ ...approval, keyId: crypto.randomUUID() }, headers)).status, 409);
	const keyId = crypto.randomUUID();
	sqlite
		.prepare(
			"INSERT INTO api_keys(id,key,key_hash,user_id,workspace_id,limit_micros,limit_reset) VALUES(?,?,?,?,?,100000,'daily')",
		)
		.run(keyId, 'hashref:qa-only', 'sha256:' + 'f'.repeat(64), userId, review.workspaceId);
	const accepted = await (await browser({ ...approval, keyId }, headers)).json();
	assert.ok(accepted.confirmation);
	assert.equal((await invoke('complete', { id: next, confirmation: accepted.confirmation })).status, 200);
	const paid = await (await invoke('status')).json();
	assert.equal(paid.chat, true);
	assert.equal(paid.keyLimit, '0.100000');
	assert.equal(paid.keyReset, 'daily');
	sqlite.prepare("UPDATE api_keys SET status='disabled' WHERE id=?").run(keyId);
	const disabled = await (await invoke('status')).json();
	assert.equal(disabled.chat, false);
	assert.equal(disabled.keyUnavailable, true);
	assert.equal(JSON.stringify(paid).includes(keyId), false);
});

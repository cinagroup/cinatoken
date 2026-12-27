import { Hono, type Context } from 'hono';
import { applicationGrants } from '@octafuse/core';
import { grantId, seekConfig } from '@/lib/cinaseek-config';
import type { UserEnv } from '@/lib/user-env';
import { USER_PRINCIPAL_PRECONDITION_HEADER } from '@/lib/user-principal-precondition';
import { USER_WORKSPACE_PRECONDITION_HEADER } from '@/lib/user-workspace-precondition';

export const userCinaSeekRoutes = new Hono<UserEnv>();

function owner(c: Context<UserEnv>) {
	const { userId, subject } = c.get('principal');
	return { userId, subject, workspaceId: c.get('workspaceContext').currentWorkspace.id };
}

userCinaSeekRoutes.get('/', async (c) => {
	const config = seekConfig(c.env);
	if (!config) return c.json({ enabled: false });
	const grants = applicationGrants(c.get('repositories').client);
	const id = c.req.query('transaction');
	const pending = id && grantId.test(id) ? await grants.inspect(config.origin, id) : null;
	return c.json({
		enabled: true,
		origin: config.origin,
		canChat: config.chat && c.get('principal').capabilities.includes('gateway_keys.manage'),
		pending,
		grants: await grants.list(owner(c)),
		workspaceId: owner(c).workspaceId,
	});
});

userCinaSeekRoutes.post('/', async (c) => {
	const config = seekConfig(c.env);
	if (!config) return c.json({ error: 'disabled' }, 404);
	// Both validated preconditions are mandatory, including for an already open consent tab.
	if (!c.req.header(USER_PRINCIPAL_PRECONDITION_HEADER) || !c.req.header(USER_WORKSPACE_PRECONDITION_HEADER))
		return c.json({ error: 'context_required' }, 428);
	const body = await c.req.json().catch(() => null);
	if (!body || typeof body.id !== 'string' || !grantId.test(body.id)) return c.json({ error: 'bad_input' }, 400);
	const grants = applicationGrants(c.get('repositories').client);
	if (body.action === 'approve' && typeof body.chat === 'boolean' && (!body.chat || config.chat)) {
		const account = owner(c);
		if (body.chat) {
			if (
				!c.get('principal').capabilities.includes('gateway_keys.manage') ||
				typeof body.keyId !== 'string' ||
				!grantId.test(body.keyId)
			)
				return c.json({ error: 'key_required' }, 400);
			const key = await c.get('repositories').apiKeys.getApiKeyByIdInWorkspace(body.keyId, account.workspaceId);
			if (
				!key ||
				key.status !== 'active' ||
				key.user_id !== account.userId ||
				(key.expires_at && !(Date.parse(key.expires_at) > Date.now()))
			)
				return c.json({ error: 'key_unavailable' }, 409);
		}
		const confirmation = await grants.approve(config.origin, body.id, account, body.chat ? body.keyId : null);
		if (confirmation) return c.json({ confirmation, origin: config.origin });
	} else if (body.action === 'revoke' && (await grants.revoke(owner(c), body.id))) {
		return c.json({ revoked: true });
	}
	return c.json({ error: 'grant_changed' }, 409);
});

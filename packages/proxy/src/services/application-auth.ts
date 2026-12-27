import { applicationGrants, resolveApplicationGrant } from '@octafuse/core';
import type { Context } from 'hono';
import type { Env } from '../app';
import { assertTextRequestActive } from '../middleware/text-request-lifecycle';
import { authenticateApiKeyByLookupHash } from './api-key-auth';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

/** Short-lived service proof scoped to one method, path, origin, grant and operation. */
export async function authenticateApplication(c: Context<Env>, credential: string) {
	const env = c.get('applicationEnv') ?? c.env;
	const origin = env?.CINASEEK_ORIGIN;
	const secret = env?.CINASEEK_INFERENCE_SECRET;
	const { method, path } = c.req;
	const chat = method === 'POST' && path === '/v1/chat/completions';
	if (!chat && !(method === 'GET' && path === '/v1/models')) return null;
	if (
		env?.CINASEEK_CHAT_ENABLED !== 'true' ||
		!origin?.startsWith('https://') ||
		!secret ||
		!/^[!-~]{32,}$/.test(secret) ||
		c.req.header('origin') ||
		c.req.header('cookie') ||
		new URL(c.req.url).search ||
		credential.length > 280
	)
		return null;
	const [version, principal, id, operation, time, signature, ...extra] = credential.split('.');
	if (
		extra.length ||
		version !== 'csk1' ||
		!principal ||
		!hex.test(principal) ||
		!id ||
		!uuid.test(id) ||
		!operation ||
		!uuid.test(operation) ||
		!time ||
		!/^\d{13}$/.test(time) ||
		Math.abs(Date.now() - Number(time)) > 30_000 ||
		!signature ||
		!hex.test(signature)
	)
		return null;
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['verify'],
	);
	const message = JSON.stringify([version, origin, method, path, principal, id, operation, time]);
	const tag = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
	if (!(await crypto.subtle.verify('HMAC', key, tag, encoder.encode(message)))) return null;
	assertTextRequestActive(c);
	const repositories = c.get('repositories');
	const consumer = { origin, principal };
	const context = await resolveApplicationGrant(repositories, consumer, id);
	if (!context?.grant.chat || !context.grant.billingKeyId) return null;
	const grants = applicationGrants(repositories.client);
	const lookupHash = await grants.billingHash(consumer, id);
	if (!lookupHash || !/^sha256:[a-f0-9]{64}$/.test(lookupHash)) return null;
	assertTextRequestActive(c);
	const auth = await authenticateApiKeyByLookupHash(repositories, lookupHash);
	if (
		!auth ||
		auth.workspaceId !== context.workspace.id ||
		auth.userId !== context.user.id ||
		auth.keyId !== context.grant.billingKeyId
	)
		return null;
	assertTextRequestActive(c);
	if (chat) {
		if (!(await grants.claim(consumer, id, operation))) return null;
		c.set('applicationGenerationId', 'gen-' + operation);
	}
	return { auth, lookupHash };
}

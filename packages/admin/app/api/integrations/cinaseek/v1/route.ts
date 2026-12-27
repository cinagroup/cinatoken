import { applicationGrants, resolveApplicationGrant } from '@octafuse/core';
import { BILLING_CURRENCY_KEY, normalizeBillingCurrencyCode } from '@octafuse/core/lib/billing-currency';
import { getCloudflareEnv } from '@/lib/cloudflare';
import { resolveAdminRequestRuntime } from '@/lib/admin-request-runtime';
import { timingSafeEqualSecret } from '@/lib/auth';
import { grantId, seekConfig } from '@/lib/cinaseek-config';
import { readLimitedCinaAuthEventBody } from '@/lib/cinaauth/organization-event-signature';
import { listUserActivityService, userBudgetOverview } from '@/lib/services/user/activity-service';

export const dynamic = 'force-dynamic';

function reply(data: unknown, status = 200) {
	return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function configuration(request: Request) {
	return seekConfig(
		getCloudflareEnv(request) ?? {
			CINASEEK_ORIGIN: process.env.CINASEEK_ORIGIN,
			CINASEEK_SERVICE_SECRET: process.env.CINASEEK_SERVICE_SECRET,
			CINASEEK_CHAT_ENABLED: process.env.CINASEEK_CHAT_ENABLED,
		},
	);
}

/** Native shells open external HTTPS links in a browser. Start there without transferring any session. */
export function GET(request: Request) {
	const config = configuration(request);
	if (!config || new URL(request.url).search) return reply({ error: 'disabled' }, 404);
	return new Response(null, {
		status: 303,
		headers: {
			Location: config.origin + '/token/account',
			'Referrer-Policy': 'no-referrer',
			'Cache-Control': 'no-store',
		},
	});
}

/** Private consumer transport. It never accepts a Token browser session or a client-selected owner. */
export async function POST(request: Request) {
	const config = configuration(request);
	if (!config) return reply({ error: 'disabled' }, 404);
	if (
		request.headers.has('cookie') ||
		request.headers.has('origin') ||
		!(await timingSafeEqualSecret(request.headers.get('authorization') ?? '', 'Bearer ' + config.secret))
	)
		return reply({ error: 'unauthorized' }, 401);
	const invalid = () => reply({ error: 'invalid' }, 400);
	const changed = () => reply({ error: 'grant_changed' }, 409);
	if (request.headers.get('content-type') !== 'application/json') return invalid();
	let input: Record<string, unknown>;
	try {
		input = JSON.parse(
			new TextDecoder('utf-8', { fatal: true }).decode(await readLimitedCinaAuthEventBody(request, 4096)),
		);
	} catch {
		return invalid();
	}
	if (
		!input ||
		input.origin !== config.origin ||
		typeof input.principal !== 'string' ||
		!/^[a-f0-9]{64}$/.test(input.principal)
	)
		return invalid();
	const { action, id, confirmation } = input;
	const consumer = { origin: config.origin, principal: input.principal };
	try {
		const {
			storage: { repositories },
		} = await resolveAdminRequestRuntime(request);
		const grants = applicationGrants(repositories.client);
		if (action === 'start') {
			const transaction = await grants.begin(consumer);
			return transaction?.status === 'pending' ? reply({ transaction: transaction.id }) : changed();
		}
		if (action !== 'status' && (typeof id !== 'string' || !grantId.test(id))) return invalid();
		if (
			action === 'complete' &&
			typeof id === 'string' &&
			typeof confirmation === 'string' &&
			grantId.test(confirmation)
		) {
			return (await grants.complete(consumer, id, confirmation)) ? reply({ ok: true }) : changed();
		}
		if (action === 'disconnect' && typeof id === 'string') {
			return (await grants.disconnect(consumer, id)) ? reply({ ok: true }) : changed();
		}
		if (action !== 'status' && action !== 'usage' && action !== 'receipt') return invalid();
		const current = await grants.current(consumer);
		if (!current || current.status !== 'active') {
			if (action !== 'status') return changed();
			return reply(
				current ? { status: current.status, id: current.id, expiresAt: current.expiresAt } : { status: 'unlinked' },
			);
		}
		if (action !== 'status' && current.id !== id) return changed();
		const context = await resolveApplicationGrant(repositories, consumer, current.id);
		if (!context) return action === 'status' ? reply({ status: 'unavailable', id: current.id }) : changed();
		const { user, workspace, grant } = context;
		if (action === 'receipt') {
			const operation = input.operation;
			if (typeof operation !== 'string' || !grantId.test(operation)) return invalid();
			const amount = await grants.receipt(consumer, grant.id, operation);
			const currency = normalizeBillingCurrencyCode(
				await repositories.systemConfig.getConfig(BILLING_CURRENCY_KEY),
			);
			return reply({ id: grant.id, operation, currency, basis: 'settled', amount });
		}
		if (action === 'usage') {
			const usage = await listUserActivityService(repositories, user.id, workspace.id, {
				range: '30d',
				charge_basis: 'settled',
				page: '1',
				page_size: '50',
			});
			if (usage?.chargeBasis !== 'settled') return changed();
			return reply({
				id: grant.id,
				currency: usage.billingCurrency,
				basis: 'settled',
				logs: usage.logs.map(({ id, modelId, createdAt, chargedCost, totalTokens, status }) => ({
					id,
					modelId,
					createdAt,
					amount: chargedCost?.toFixed(6) ?? null,
					totalTokens,
					status,
				})),
			});
		}
		const lookup = grant.chat && config.chat ? await grants.billingHash(consumer, grant.id) : null;
		const key = lookup ? await repositories.apiKeys.getActiveApiKeyWithUserByLookupHash(lookup) : null;
		const chat =
			!!key && key.id === grant.billingKeyId && key.user_id === user.id && key.workspace_id === workspace.id;
		const budget = userBudgetOverview(user, true);
		const currency = normalizeBillingCurrencyCode(await repositories.systemConfig.getConfig(BILLING_CURRENCY_KEY));
		return reply({
			status: 'active',
			id: grant.id,
			expiresAt: grant.expiresAt,
			chat,
			keyUnavailable: grant.chat && config.chat && !chat,
			keyLimit: chat && key.limit_micros !== null ? (key.limit_micros / 1_000_000).toFixed(6) : null,
			keyReset: chat ? key.limit_reset : null,
			workspace: workspace.name,
			type: workspace.scopeType,
			currency,
			budget: budget.status,
			remaining: budget.totalRemaining?.toFixed(6) ?? null,
			spent: budget.budgetSpent?.toFixed(6) ?? null,
			wallet: budget.walletRemaining?.toFixed(6) ?? null,
			resetAt: budget.budgetResetAt,
		});
	} catch {
		return reply({ error: 'unavailable' }, 503);
	}
}

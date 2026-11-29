import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import type {
	ApiKeyRow,
	GatewayRepositories,
	GenerationRequestLogRow,
	RequestLogRow,
	UserRow,
	WorkspaceContextProjection,
} from "@octafuse/core";
import type { UserEnv } from "@/lib/user-env";
import type { UserPrincipal } from "@/lib/user-auth";
import { userActivityRoutes } from "@/lib/routes/user/activity";
import { userWorkspacePrecondition } from "@/lib/user-workspace-precondition";
import {
	exportUserActivityCsvService,
	getUserActivityGenerationService,
	listUserActivityService,
	normalizeUserActivityQuery,
	userBudgetOverview,
	userActivityCsv,
	sanitizeUserActivityLog,
	type UserActivityLog,
	type UserActivityRepositories,
} from "./activity-service";

const USER: UserRow = {
	id: "user-1",
	email: "user@example.com",
	wallet_granted: 0,
	wallet_spent: 0,
	rate_limit: null,
	budget_max: 10,
	budget_base: 10,
	budget_spent: 2,
	budget_period: "monthly",
	budget_reset_at: "2026-09-01T00:00:00.000Z",
	budget_epoch: 3,
	budget_reserved_micros: 250_000,
	status: "active",
	metadata: null,
	charged_cost_factors: null,
	external_system: "cinaauth",
	external_user_id: "subject-1",
	created_at: "2026-01-01T00:00:00.000Z",
	updated_at: "2026-08-30T00:00:00.000Z",
};

const KEY: ApiKeyRow = {
	id: "key-1",
	key: "sk-test…1234",
	user_id: "user-1",
	workspace_id: "personal:user-1",
	name: "Production",
	status: "active",
	metadata: null,
	expires_at: null,
	rate_limit: null,
	limit_micros: null,
	limit_reset: null,
	include_byok_in_limit: false,
	limit_epoch: 0,
	last_used_at: null,
	created_at: "2026-01-01T00:00:00.000Z",
	updated_at: "2026-01-01T00:00:00.000Z",
};

const LOG: RequestLogRow = {
	id: "request-1",
	user_id: "user-1",
	api_key_id: "key-1",
	workspace_id: "personal:user-1",
	user_email: "user@example.com",
	model_id: "openai/gpt-test",
	provider_id: "secret-provider-route",
	provider_model_name: "upstream-secret-model-name",
	model_name: "GPT Test",
	provider_name: "DeepSeek",
	request_body: '{"prompt":"must never leave"}',
	upstream_request_body: '{"wire":"must never leave"}',
	request_protocol: "openai",
	request_operation: "chat.completions",
	upstream_protocol: "openai",
	upstream_operation: "chat",
	model_surface_id: null,
	route_pool_id: "private-pool",
	route_target_id: "private-target",
	adapter: "passthrough",
	route_trace: '{"private":true}',
	input_tokens: 10,
	output_tokens: 5,
	cache_read_tokens: 2,
	cache_write_tokens: 0,
	reasoning_tokens: 0,
	total_tokens: 15,
	metered_cost: 0.1,
	standard_cost: 0.3,
	charged_cost: 0.2,
	charged_wallet_cost: 0,
	ingress_host: null,
	route_group: "default",
	status: "success",
	latency_ms: 321,
	gateway_overhead_ms: 10,
	upstream_response_ms: 300,
	final_upstream_headers_ms: 100,
	first_reasoning_token_ms: null,
	first_token_ms: 120,
	stream_duration_ms: 200,
	upstream_attempt_count: 1,
	upstream_failover_count: 0,
	timing_metadata: null,
	error_message: "private upstream diagnostic",
	raw_usage: '{"private":true}',
	pricing_audit: '{"private":true}',
	provider_key_id: "private-provider-key",
	provider_key_label: "private label",
	provider_key_fingerprint: "private fingerprint",
	upstream_request_id: "private-upstream-request",
	upstream_message_id: "private-upstream-message",
	billing_kind: "llm_tokens",
	input_image_count: 0,
	output_image_count: 0,
	audio_duration_seconds: null,
	audio_characters: null,
	created_at: "2026-08-30T00:00:00.000Z",
};

const GENERATION: GenerationRequestLogRow = {
	id: "gen-owned_123",
	request_operation: "chat",
	status: "success",
	created_at: "2026-08-30T00:00:00.000Z",
	latency_ms: 321,
	final_upstream_headers_ms: 100,
	stream_duration_ms: 200,
	model_id: "deepseek/deepseek-chat",
	provider_name: "DeepSeek",
	input_tokens: 10,
	output_tokens: 5,
	cache_read_tokens: 2,
	reasoning_tokens: 1,
	native_tokens_prompt: 10,
	native_tokens_completion: 5,
	native_tokens_cached: 2,
	native_tokens_reasoning: 1,
	native_tokens_completion_images: null,
	input_image_count: 0,
	output_image_count: 0,
	upstream_message_id: "chatcmpl-safe-123",
	session_id: "session-public",
	workspace_id: "personal:user-1",
	request_origin: "https://cinatoken.com",
	http_referer: "https://app.example",
	user_agent: "CinaToken SDK/1.0",
	response_streamed: true,
	data_region: "global",
	is_byok: false,
	charged_cost_usd: "0.00042",
	upstream_inference_cost_usd: "0.00021",
	service_tier: "default",
	finish_reason: "stop",
	native_finish_reason: "stop",
	provider_responses: JSON.stringify([
		{
			status: 200,
			endpoint_id: "deepseek-official",
			provider_name: "DeepSeek",
			model_permaslug: "deepseek-chat",
			latency: 300,
			is_byok: false,
		},
	]),
};

const PRINCIPAL: UserPrincipal = {
	userId: "user-1",
	subject: "cinaauth-subject-1",
	email: "user@example.com",
	isAdmin: false,
	capabilities: [],
};

const WORKSPACE_CONTEXT: WorkspaceContextProjection = {
	workspaces: [],
	currentWorkspace: {
		id: "personal:user-1",
		name: "Personal",
		slug: "personal-user-1",
		description: null,
		scopeType: "personal",
		organizationId: null,
		organizationName: null,
		organizationSlug: null,
		personalOwnerUserId: "user-1",
		isDefault: true,
		status: "active",
		role: "owner",
		accessSource: "personal_owner",
		createdAt: "2026-08-30T00:00:00.000Z",
		updatedAt: "2026-08-30T00:00:00.000Z",
	},
	preferredWorkspaceAvailable: true,
};
WORKSPACE_CONTEXT.workspaces.push(WORKSPACE_CONTEXT.currentWorkspace);

function activityRepositories(
	calls: Array<Record<string, unknown>>,
): UserActivityRepositories {
	return {
		users: { getById: async () => USER },
		apiKeys: {
			listKeysByWorkspaceId: async (workspaceId, options) => {
				calls.push({
					kind: "keys",
					workspaceId,
					userId: options?.creatorUserId,
				});
				return [KEY];
			},
		},
		systemConfig: { getConfig: async () => "cny" },
		requestLogs: {
			getRequestLogByIdForOwner: async () => null,
			getRequestLogs: async (options) => {
				calls.push({ kind: "logs", ...options });
				return { logs: [LOG], total: 1 };
			},
			getRequestStatsByRange: async (options) => {
				calls.push({ kind: "stats", ...options });
				return {
					totalRequests: 1,
					errorCount: 0,
					successCount: 1,
					chargedCost: 0.2,
					meteredCost: 0.1,
					standardCost: 0.3,
					inputTokens: 10,
					outputTokens: 5,
					cacheReadTokens: 2,
					cacheWriteTokens: 0,
					totalTokens: 15,
					avgLatencyMs: 321,
				};
			},
			getRequestActivityGroups: async (options) => {
				calls.push({ kind: `groups:${options.dimension}`, ...options });
				if (options.dimension === "model")
					return [
						{
							id: "openai/gpt-test",
							name: "GPT Test",
							requestCount: 1,
							successCount: 1,
							errorCount: 0,
							totalTokens: 15,
							chargedCost: 0.2,
						},
					];
				if (options.dimension === "provider")
					return [
						{
							id: "DeepSeek",
							name: null,
							requestCount: 1,
							successCount: 1,
							errorCount: 0,
							totalTokens: 15,
							chargedCost: 0.2,
						},
					];
				return [
					{
						id: "key-1",
						name: "must-not-be-trusted",
						requestCount: 1,
						successCount: 1,
						errorCount: 0,
						totalTokens: 15,
						chargedCost: 0.2,
					},
				];
			},
			queryRequestTimeseries: async (options) => {
				calls.push({ kind: "timeline", ...options });
				return [
					{
						bucket:
							options.granularity === "hour"
								? "2026-08-30 12:00:00"
								: "2026-08-30",
						requestCount: 1,
						inputTokens: 10,
						outputTokens: 5,
						cacheReadTokens: 2,
						cacheWriteTokens: 0,
						totalTokens: 15,
						chargedCost: 0.2,
						avgLatencyMs: 321,
					},
				];
			},
		},
	};
}

test("Settled Activity confirms the basis across lists, aggregates and CSV without exposing pricing internals", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const repos = activityRepositories(calls);
	const baseLogs = repos.requestLogs.getRequestLogs;
	repos.requestLogs.getRequestLogs = async (options) => {
		const result = await baseLogs(options);
		return { ...result, logs: result.logs.map(row => ({ ...row,
			charged_cost: 0, settled_charged_cost: "0.600000", charged_wallet_cost: 0.4,
		})) };
	};
	const query = { charge_basis: "settled", include_charge_allocation: "true" };
	const data = await listUserActivityService(repos, USER.id, KEY.workspace_id, query, Date.parse("2026-08-30T12:00:00.000Z"));
	assert.equal(data!.chargeBasis, "settled");
	assert.equal(data!.logs[0]!.chargedCost, 0.6);
	assert.equal(data!.logs[0]!.chargedWalletCost, 0.4);
	const costQueries = calls.filter(call => ["logs", "stats", "timeline"].includes(String(call.kind)) || String(call.kind).startsWith("groups:"));
	assert.equal(costQueries.length, 6);
	assert.ok(costQueries.every(call => call.chargeBasis === "settled"));
	assert.equal(JSON.stringify(data).includes("settled_charged_cost"), false);
	const exported = await exportUserActivityCsvService(repos, USER.id, KEY.workspace_id, query, Date.parse("2026-08-30T12:00:00.000Z"));
	assert.equal(exported!.includesSettledCharge, true);
	assert.match(exported!.csv, /"0\.6"/u);
	assert.match(exported!.csv, /"0\.2","0\.4"\r\n/u);
	assert.equal(exported!.csv.includes("must never leave"), false);
	for (const raw of [undefined, null, "bad", -1, Infinity]) {
		assert.throws(() => sanitizeUserActivityLog({ ...LOG, settled_charged_cost: raw } as RequestLogRow, new Map(), true, "settled"), /projection is unavailable/u);
	}
	assert.equal(sanitizeUserActivityLog({ ...LOG, settled_charged_cost: 0.6 }, new Map()).chargedCost, LOG.charged_cost);
});

test("Activity Generation detail is tenant-scoped and exposes only the shared safe projection", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const repos = activityRepositories(calls);
	repos.requestLogs.getRequestLogByIdForOwner = async (options) => {
		calls.push({ kind: "generation", ...options });
		return GENERATION;
	};

	const output = await getUserActivityGenerationService(
		repos,
		"user-1",
		"personal:user-1",
		"gen-owned_123",
	);

	assert.ok(output);
	assert.deepEqual(calls, [
		{
			kind: "generation",
			id: "gen-owned_123",
			userId: "user-1",
			workspaceId: "personal:user-1",
		},
	]);
	assert.equal(output.model, "deepseek/deepseek-chat");
	assert.equal(output.total_cost, 0.00042);
	assert.equal(output.provider_responses?.[0]?.provider_name, "DeepSeek");
	const publicDetail = output as unknown as Record<string, unknown>;
	for (const forbidden of [
		"request_body",
		"upstream_request_body",
		"error_message",
		"route_trace",
		"provider_key_id",
		"provider_key_label",
		"provider_key_fingerprint",
		"upstream_request_id",
		"pricing_audit",
		"raw_usage",
	]) {
		assert.equal(Object.hasOwn(publicDetail, forbidden), false, forbidden);
	}
});

test("Activity Generation detail fails closed before or after the tenant lookup", async () => {
	let calls = 0;
	const repos = activityRepositories([]);
	repos.requestLogs.getRequestLogByIdForOwner = async () => {
		calls += 1;
		return GENERATION;
	};

	assert.equal(
		await getUserActivityGenerationService(
			repos,
			"user-1",
			"personal:user-1",
			"request-1",
		),
		null,
	);
	assert.equal(calls, 0);

	assert.equal(
		await getUserActivityGenerationService(
			repos,
			"user-1",
			"organization:other",
			"gen-owned_123",
		),
		null,
	);
	assert.equal(calls, 1);
});

test("Activity Generation detail remains available when a non-USD deployment has no USD charge snapshot", async () => {
	const repos = activityRepositories([]);
	repos.requestLogs.getRequestLogByIdForOwner = async () => ({
		...GENERATION,
		charged_cost_usd: null,
	});

	const output = await getUserActivityGenerationService(
		repos,
		"user-1",
		"personal:user-1",
		"gen-owned_123",
	);
	assert.ok(output);
	assert.equal(output.total_cost, null);
	assert.equal(output.usage, null);
});

test("Activity Generation route returns a no-store portal response without Gateway key material", async () => {
	const repos = activityRepositories([]);
	repos.requestLogs.getRequestLogByIdForOwner = async (options) => {
		assert.deepEqual(options, {
			id: "gen-owned_123",
			userId: "user-1",
			workspaceId: "personal:user-1",
		});
		return GENERATION;
	};
	const app = new Hono<UserEnv>();
	app.use("*", async (c, next) => {
		c.set("repositories", repos as unknown as GatewayRepositories);
		c.set("principal", PRINCIPAL);
		c.set("workspaceContext", WORKSPACE_CONTEXT);
		await next();
	});
	app.route("/activity", userActivityRoutes);

	const response = await app.request("/activity/gen-owned_123");
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("cache-control"), "private, no-store");
	const body = await response.text();
	assert.match(body, /"id":"gen-owned_123"/u);
	assert.doesNotMatch(
		body,
		/request_body|route_trace|provider_key|pricing_audit|secret-provider/u,
	);
});

test("ordinary Activity forces user scope and returns only allowlisted log fields", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const output = await listUserActivityService(
		activityRepositories(calls),
		"user-1",
		"personal:user-1",
		{
			range: "30d",
			page: "2",
			page_size: "50",
			api_key_id: "key-1",
			model_id: "openai/gpt-test",
			provider_name: "DeepSeek",
			status: "success",
		},
		Date.parse("2026-08-30T12:00:00.000Z"),
	);

	assert.ok(output);
	assert.equal(output.workspaceId, "personal:user-1");
	assert.equal(output.billingCurrency, "CNY");
	assert.equal(calls.length, 7);
	assert.equal(
		calls.every((call) => call.userId === "user-1"),
		true,
	);
	assert.equal(
		calls.every((call) => call.workspaceId === "personal:user-1"),
		true,
	);
	assert.equal(calls.find((call) => call.kind === "logs")?.apiKeyId, "key-1");
	for (const kind of [
		"stats",
		"groups:model",
		"groups:apiKey",
		"groups:provider",
		"timeline",
	]) {
		const call = calls.find((entry) => entry.kind === kind);
		assert.equal(call?.apiKeyId, "key-1");
		assert.equal(call?.modelId, "openai/gpt-test");
		assert.equal(call?.providerName, "DeepSeek");
		assert.equal(call?.status, "success");
	}
	assert.equal(
		calls.find((entry) => entry.kind === "timeline")?.granularity,
		"day",
	);
	assert.deepEqual(output.analytics, {
		limit: 10,
		models: [
			{
				id: "openai/gpt-test",
				name: "GPT Test",
				requestCount: 1,
				successCount: 1,
				errorCount: 0,
				totalTokens: 15,
				chargedCost: 0.2,
			},
		],
		apiKeys: [
			{
				id: "key-1",
				name: "Production",
				requestCount: 1,
				successCount: 1,
				errorCount: 0,
				totalTokens: 15,
				chargedCost: 0.2,
			},
		],
		providers: [
			{
				id: "DeepSeek",
				name: "DeepSeek",
				requestCount: 1,
				successCount: 1,
				errorCount: 0,
				totalTokens: 15,
				chargedCost: 0.2,
			},
		],
	});
	assert.deepEqual(output.timeline, {
		granularity: "day",
		points: [
			{
				bucket: "2026-08-30T00:00:00.000Z",
				requestCount: 1,
				inputTokens: 10,
				outputTokens: 5,
				cacheReadTokens: 2,
				cacheWriteTokens: 0,
				totalTokens: 15,
				chargedCost: 0.2,
				avgLatencyMs: 321,
			},
		],
	});
	assert.deepEqual(output.budget, {
		status: "finite",
		budgetMax: 10,
		budgetBase: 10,
		budgetSpent: 2,
		budgetReserved: 0.25,
		budgetReservedMicros: 250_000,
		budgetRemaining: 7.75,
		budgetPeriod: "monthly",
		budgetResetAt: "2026-09-01T00:00:00.000Z",
	});
	assert.deepEqual(output.logs[0], {
		id: "request-1",
		apiKeyId: "key-1",
		apiKeyName: "Production",
		modelId: "openai/gpt-test",
		modelName: "GPT Test",
		providerName: "DeepSeek",
		protocol: "openai",
		operation: "chat.completions",
		status: "success",
		inputTokens: 10,
		outputTokens: 5,
		totalTokens: 15,
		chargedCost: 0.2,
		latencyMs: 321,
		billingKind: "llm_tokens",
		inputImageCount: 0,
		outputImageCount: 0,
		audioDurationSeconds: null,
		audioCharacters: null,
		createdAt: "2026-08-30T00:00:00.000Z",
	});
	const publicLog = output.logs[0] as Record<string, unknown>;
	for (const forbidden of [
		"providerId",
		"requestBody",
		"upstreamRequestBody",
		"errorMessage",
		"routeTrace",
		"providerKeyId",
		"upstreamRequestId",
		"pricingAudit",
	]) {
		assert.equal(Object.hasOwn(publicLog, forbidden), false, forbidden);
	}
});

test("Activity query bounds pagination and ignores unknown filters", () => {
	assert.deepEqual(
		normalizeUserActivityQuery({
			range: "forever",
			page: "-4",
			page_size: "999",
			status: "provider-secret",
			provider_name: "DeepSeek\nprivate-diagnostic",
		}),
		{
			range: "7d",
			page: 1,
			pageSize: 100,
			apiKeyId: undefined,
			modelId: undefined,
			providerName: undefined,
			status: undefined,
		},
	);
});

test("Activity drops unsafe Provider display-name snapshots", async () => {
	const repos = activityRepositories([]);
	repos.requestLogs.getRequestLogs = async () => ({
		logs: [{ ...LOG, provider_name: "DeepSeek\u0000private" }],
		total: 1,
	});
	const originalGroups = repos.requestLogs.getRequestActivityGroups;
	repos.requestLogs.getRequestActivityGroups = async (options) =>
		options.dimension === "provider"
			? [
					{
						id: "DeepSeek\u0000private",
						name: null,
						requestCount: 1,
						successCount: 1,
						errorCount: 0,
						totalTokens: 15,
						chargedCost: 0.2,
					},
				]
			: originalGroups(options);
	repos.requestLogs.queryRequestTimeseries = async () => [
		{
			bucket: "2026-02-30 12:00:00",
			requestCount: 1,
			inputTokens: 1,
			outputTokens: 1,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			totalTokens: 2,
			chargedCost: 0.1,
			avgLatencyMs: 10,
		},
		{
			bucket: "2026-08-30 12:00:00",
			requestCount: -1,
			inputTokens: Number.POSITIVE_INFINITY,
			outputTokens: 5,
			cacheReadTokens: 2,
			cacheWriteTokens: 0,
			totalTokens: 15,
			chargedCost: Number.NaN,
			avgLatencyMs: -20,
		},
	];

	const output = await listUserActivityService(
		repos,
		"user-1",
		"personal:user-1",
		{ range: "7d" },
		Date.parse("2026-08-30T12:00:00.000Z"),
	);

	assert.ok(output);
	assert.equal(output.logs[0]?.providerName, null);
	assert.deepEqual(output.analytics.providers, []);
	assert.deepEqual(output.timeline.points, [
		{
			bucket: "2026-08-30T12:00:00.000Z",
			requestCount: 0,
			inputTokens: 0,
			outputTokens: 5,
			cacheReadTokens: 2,
			cacheWriteTokens: 0,
			totalTokens: 15,
			chargedCost: 0,
			avgLatencyMs: null,
		},
	]);
});

test("CSV export is user-scoped, bounded, and neutralizes spreadsheet formulas", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const exported = await exportUserActivityCsvService(
		activityRepositories(calls),
		"user-1",
		"personal:user-1",
		{ range: "7d", api_key_id: "key-1" },
		Date.parse("2026-08-30T12:00:00.000Z"),
	);
	assert.ok(exported);
	assert.equal(
		calls.every((call) => call.userId === "user-1"),
		true,
	);
	assert.equal(
		calls.every((call) => call.workspaceId === "personal:user-1"),
		true,
	);
	assert.equal(exported.rowCount, 1);
	assert.equal(exported.truncated, false);
	assert.equal(exported.billingCurrency, "CNY");
	assert.match(exported.csv, /charged_cost_cny/u);

	const formulaRow: UserActivityLog = {
		id: "request-2",
		apiKeyId: "key-1",
		apiKeyName: '=HYPERLINK("https://evil")',
		modelId: "model",
		modelName: "Model",
		providerName: "+malicious-provider",
		protocol: "openai",
		operation: "chat",
		status: "success",
		inputTokens: 1,
		outputTokens: 1,
		totalTokens: 2,
		chargedCost: 0,
		latencyMs: 1,
		billingKind: null,
		inputImageCount: 0,
		outputImageCount: 0,
		audioDurationSeconds: null,
		audioCharacters: null,
		createdAt: "2026-08-30T00:00:00.000Z",
	};
	assert.match(
		userActivityCsv([formulaRow]),
		/"'=HYPERLINK\(""https:\/\/evil""\)"/u,
	);
	assert.match(userActivityCsv([formulaRow]), /"'\+malicious-provider"/u);
	assert.match(
		userActivityCsv([formulaRow]),
		/"input_image_count","output_image_count","audio_duration_seconds","audio_characters"/u,
	);
});

test("CSV export keeps a stable page size so later offsets cannot overlap", async () => {
	const pageSizes: number[] = [];
	const repos = activityRepositories([]);
	repos.requestLogs.getRequestLogs = async (options) => {
		pageSizes.push(options.pageSize ?? 0);
		const start = ((options.page ?? 1) - 1) * (options.pageSize ?? 100);
		const count = Math.max(0, Math.min(options.pageSize ?? 100, 150 - start));
		return {
			logs: Array.from({ length: count }, (_, offset) => ({
				...LOG,
				id: `request-${start + offset + 1}`,
			})),
			total: 150,
		};
	};
	const exported = await exportUserActivityCsvService(
		repos,
		"user-1",
		"personal:user-1",
		{ range: "7d" },
		Date.parse("2026-08-30T12:00:00.000Z"),
	);
	assert.ok(exported);
	assert.deepEqual(pageSizes, [100, 100]);
	assert.equal(exported.rowCount, 150);
	assert.match(exported.csv, /request-150/u);
});

test("CSV route reports the authorized workspace even for an empty export", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const repos = activityRepositories(calls);
	repos.requestLogs.getRequestLogs = async (options) => {
		calls.push({ kind: "logs", ...options });
		return { logs: [], total: 0 };
	};
	const workspaceId = "organization:测试/scope";
	const context: WorkspaceContextProjection = {
		...WORKSPACE_CONTEXT,
		currentWorkspace: {
			...WORKSPACE_CONTEXT.currentWorkspace,
			id: workspaceId,
		},
	};
	const app = new Hono<UserEnv>();
	app.use("*", async (c, next) => {
		c.set("repositories", repos as unknown as GatewayRepositories);
		c.set("principal", PRINCIPAL);
		c.set("workspaceContext", context);
		await next();
	});
	app.use("*", userWorkspacePrecondition);
	app.route("/user/activity", userActivityRoutes);
	const response = await app.request("/user/activity/export.csv", {
		headers: { "X-CinaToken-Workspace": encodeURIComponent(workspaceId) },
	});
	assert.equal(response.status, 200);
	assert.equal(
		response.headers.get("X-CinaToken-Workspace-Id"),
		encodeURIComponent(workspaceId),
	);
	assert.equal(response.headers.get("X-CinaToken-Export-Count"), "0");
	assert.equal(response.headers.get("X-CinaToken-Export-Total"), "0");
	assert.equal(response.headers.get("X-CinaToken-Export-Truncated"), "false");
	assert.equal(response.headers.get("X-CinaToken-Billing-Currency"), "CNY");
	assert.equal(response.headers.get("cache-control"), "private, no-store");
	assert.equal(
		calls.every((call) => call.workspaceId === workspaceId),
		true,
	);
	assert.doesNotMatch(
		await response.text(),
		/request_body|route_trace|provider_key|raw_usage|provider-secret/u,
	);
});

test("a stale or malformed Activity CSV workspace precondition prevents repository access", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const repos = activityRepositories(calls);
	const app = new Hono<UserEnv>();
	app.use("*", async (c, next) => {
		c.set("repositories", repos as unknown as GatewayRepositories);
		c.set("principal", PRINCIPAL);
		c.set("workspaceContext", WORKSPACE_CONTEXT);
		await next();
	});
	app.use("*", userWorkspacePrecondition);
	app.route("/user/activity", userActivityRoutes);
	for (const [header, status] of [
		["organization:other", 409],
		["%broken", 400],
	] as const) {
		const response = await app.request("/user/activity/export.csv", {
			headers: { "X-CinaToken-Workspace": header },
		});
		assert.equal(response.status, status);
	}
	assert.deepEqual(calls, []);
});

test("Wallet budget extension combines both pools once, retaining prior debt and reservations", () => {
	const account = { ...USER, wallet_granted: 20, wallet_spent: 3 };
	assert.equal(
		Object.hasOwn(userBudgetOverview(account), "walletGranted"),
		false,
	);
	assert.equal(userBudgetOverview(account, true).totalRemaining, 24.75);
	assert.equal(userBudgetOverview(account, true).walletRemaining, 17);
	const overdrawn = {
		...account,
		budget_max: 1,
		budget_spent: 6,
		wallet_granted: 5,
		wallet_spent: 0,
		budget_reserved_micros: 0,
	};
	assert.equal(userBudgetOverview(overdrawn, true).totalRemaining, 0);
	assert.equal(
		userBudgetOverview({ ...overdrawn, wallet_granted: 7 }, true)
			.totalRemaining,
		2,
	);
	const reset = {
		...account,
		budget_spent: 0,
		budget_epoch: 4,
		budget_reserved_micros: 0,
	};
	assert.equal(userBudgetOverview(reset, true).walletRemaining, 17);
	assert.equal(userBudgetOverview(reset, true).totalRemaining, 27);
	const unlimited = userBudgetOverview({ ...account, budget_max: null }, true);
	assert.equal(unlimited.status, "unlimited");
	assert.equal(unlimited.totalRemaining, null);
	assert.equal(unlimited.walletRemaining, 17);
});

test("Wallet overview keeps micro-unit precision and never invents an invalid balance", () => {
	const tiny = {
		...USER,
		budget_max: 0.000003,
		budget_spent: 0.000001,
		wallet_granted: 0.000004,
		wallet_spent: 0.000002,
		budget_reserved_micros: 1,
	};
	assert.equal(userBudgetOverview(tiny, true).totalRemaining, 0.000003);
	for (const invalid of [
		NaN,
		-1,
		Infinity,
		Number.MAX_SAFE_INTEGER,
		undefined,
	]) {
		const overview = userBudgetOverview(
			{ ...USER, wallet_granted: invalid } as UserRow,
			true,
		);
		assert.equal(overview.status, "unavailable");
		assert.equal(overview.totalRemaining, null);
		assert.equal(overview.walletGranted, null);
		assert.equal(overview.walletRemaining, null);
	}
	const overflow = userBudgetOverview(
		{ ...USER, budget_max: 8_000_000_000, wallet_granted: 8_000_000_000 },
		true,
	);
	assert.equal(overflow.status, "unavailable");
	assert.equal(overflow.totalRemaining, null);
});

test("Activity route negotiates wallet details without breaking legacy clients or tenant scoping", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const repos = activityRepositories(calls);
	repos.users.getById = async () => ({
		...USER,
		wallet_granted: 20,
		wallet_spent: 3,
	});
	const app = new Hono<UserEnv>();
	app.use("*", async (c, next) => {
		c.set("repositories", repos as unknown as GatewayRepositories);
		c.set("principal", PRINCIPAL);
		c.set("workspaceContext", WORKSPACE_CONTEXT);
		await next();
	});
	app.route("/activity", userActivityRoutes);
	for (const flag of [
		"",
		"?include_wallet=false",
		"?include_wallet=TRUE",
		"?include_wallet=true",
	]) {
		const response = await app.request("/activity" + flag);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
		const body = (await response.json()) as {
			data: { workspaceId: string; budget: Record<string, unknown> };
		};
		assert.equal(body.data.workspaceId, WORKSPACE_CONTEXT.currentWorkspace.id);
		if (flag === "?include_wallet=true") {
			assert.equal(body.data.budget.totalRemaining, 24.75);
			assert.equal(body.data.budget.walletRemaining, 17);
		} else
			assert.equal(Object.hasOwn(body.data.budget, "walletGranted"), false);
	}
	assert.ok(
		calls
			.filter((call) => call.kind === "logs")
			.every(
				(call) =>
					call.userId === USER.id &&
					call.workspaceId === WORKSPACE_CONTEXT.currentWorkspace.id,
			),
	);
});

test("Activity recorded charge allocation is independent opt-in and strictly sanitizes only public money", async () => {
	const names = new Map([[KEY.id, KEY.name]]);
	const source = (changes: Record<string, unknown>) =>
		({
			...LOG,
			charged_cost: 0.3,
			charged_wallet_cost: 0.1,
			...changes,
		}) as unknown as RequestLogRow;
	assert.equal(
		Object.hasOwn(
			sanitizeUserActivityLog(source({}), names),
			"chargedWalletCost",
		),
		false,
	);
	for (const [raw, expected] of [
		[0.1, 0.1],
		["0.100000", 0.1],
		[0, 0],
		["0.000001", 0.000001],
		[null, null],
		["", null],
		[true, null],
		["bad", null],
		["0." + "0".repeat(400) + "1", null],
		[-1, null],
		[Infinity, null],
	] as const) {
		const output = sanitizeUserActivityLog(
			source({ charged_wallet_cost: raw }),
			names,
			true,
		);
		assert.equal(output.chargedWalletCost, expected);
		assert.equal(JSON.stringify(output).includes("must never leave"), false);
		assert.equal(Object.hasOwn(output, "provider_id"), false);
	}
	assert.equal(
		Object.hasOwn(
			sanitizeUserActivityLog(
				source({ charged_wallet_cost: undefined }),
				names,
				true,
			),
			"chargedWalletCost",
		),
		false,
	);
	for (const charged_cost of [
		null,
		undefined,
		"",
		true,
		"bad",
		"0." + "0".repeat(400) + "1",
		-1,
		Infinity,
	]) {
		assert.equal(
			sanitizeUserActivityLog(
				source({ charged_cost, charged_wallet_cost: 0 }),
				names,
				true,
			).chargedWalletCost,
			null,
		);
	}
	assert.equal(
		normalizeUserActivityQuery({ include_charge_allocation: true })
			.includeChargeAllocation,
		undefined,
	);
	assert.equal(
		normalizeUserActivityQuery({ include_charge_allocation: "true" })
			.includeChargeAllocation,
		true,
	);
});

test("Activity allocation negotiation keeps legacy JSON/CSV stable and carries user/workspace/Key filters", async () => {
	const calls: Array<Record<string, unknown>> = [];
	const repos = activityRepositories(calls);
	repos.requestLogs.getRequestLogs = async (options) => {
		calls.push({ kind: "logs", ...options });
		return {
			logs: [{ ...LOG, charged_cost: 0.3, charged_wallet_cost: 0.1 }],
			total: 1,
		};
	};
	const app = new Hono<UserEnv>();
	app.use("*", async (c, next) => {
		c.set("repositories", repos as unknown as GatewayRepositories);
		c.set("principal", PRINCIPAL);
		c.set("workspaceContext", WORKSPACE_CONTEXT);
		await next();
	});
	app.route("/activity", userActivityRoutes);
	for (const flag of [
		"",
		"&include_wallet=true",
		"&include_charge_allocation=false",
		"&include_charge_allocation=TRUE",
		"&include_charge_allocation=true",
	]) {
		const response = await app.request("/activity?api_key_id=key-1" + flag);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "private, no-store");
		const body = (await response.json()) as {
			data: { workspaceId: string; logs: Array<Record<string, unknown>> };
		};
		const data = body.data;
		assert.equal(data.workspaceId, WORKSPACE_CONTEXT.currentWorkspace.id);
		if (flag === "&include_charge_allocation=true")
			assert.equal(data.logs[0].chargedWalletCost, 0.1);
		else assert.equal(Object.hasOwn(data.logs[0], "chargedWalletCost"), false);
	}
	for (const optIn of [false, true]) {
		const response = await app.request(
			"/activity/export.csv?api_key_id=key-1" +
				(optIn ? "&include_charge_allocation=true" : ""),
		);
		assert.equal(response.status, 200);
		assert.equal(
			response.headers.get("X-CinaToken-Charge-Allocation"),
			optIn ? "v1" : null,
		);
		const csv = await response.text();
		assert.equal(csv.includes("charged_wallet_cost_cny"), optIn);
		if (optIn) assert.match(csv, /"0.2","0.1"\r\n$/u);
	}
	assert.ok(
		calls
			.filter((x) => x.kind === "logs")
			.every(
				(x) =>
					x.userId === USER.id &&
					x.workspaceId === WORKSPACE_CONTEXT.currentWorkspace.id &&
					x.apiKeyId === KEY.id,
			),
	);
});

test("Activity opt-in CSV preserves exact micro-units and leaves both allocation cells blank for unknown or inconsistent rows", () => {
	const row = sanitizeUserActivityLog(
		{ ...LOG, charged_cost: 0.3, charged_wallet_cost: 0.1 },
		new Map(),
		true,
	);
	const text = userActivityCsv(
		[
			row,
			{ ...row, chargedCost: 0.000002, chargedWalletCost: 0.000001 },
			{ ...row, chargedCost: 0, chargedWalletCost: 0 },
			{ ...row, chargedWalletCost: null },
			{ ...row, chargedWalletCost: undefined },
			{ ...row, chargedWalletCost: 0.4 },
			{ ...row, chargedCost: 1e-16, chargedWalletCost: 0 },
			{ ...row, chargedCost: 9_000_000_000, chargedWalletCost: 0.000001 },
		],
		"CNY",
		true,
	);
	const lines = text.split("\r\n");
	assert.match(
		lines[0],
		/"charged_period_cost_cny","charged_wallet_cost_cny"$/u,
	);
	assert.match(lines[1], /"0.2","0.1"$/u);
	assert.match(lines[2], /"0.000001","0.000001"$/u);
	assert.match(lines[3], /"0","0"$/u);
	for (const line of lines.slice(4, 9)) assert.match(line, /"",""$/u);
	assert.equal(
		userActivityCsv([row], "CNY").includes("charged_wallet_cost"),
		false,
	);
});

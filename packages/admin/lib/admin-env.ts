import type { CatalogEnv } from '@/lib/catalog/catalog-config';
import type { D1Database } from '@cloudflare/workers-types';
import type { ChainJobMessage, GatewayRepositories, HyperdriveBinding, StorageContext } from '@octafuse/core';
import type { AdminPrincipal } from '@/lib/admin-principal';
import type { PlaygroundRealtimeNodeDispatch } from '@/lib/services/admin/playground-realtime-service';

/** Admin Hono 应用：Cloudflare 绑定与请求级变量。 */
export type AdminBindings = CatalogEnv & {
	DB?: D1Database;
	HYPERDRIVE?: HyperdriveBinding;
	ASSETS?: unknown;
	CINAAUTH_AUTH_SERVICE?: Fetcher;
	CINAAUTH_ISSUER?: string;
	CINAAUTH_ACCOUNT_ORIGIN?: string;
	CINATOKEN_APP_ORIGIN?: string;
	/** Exact `true` requires a revision for legacy generic writes to Web-managed config keys. */
	CINATOKEN_ADMIN_CONFIG_REQUIRE_REVISION?: string;
	/** Exact `true` requires client profile_revision on global Gateway Key PATCH/DELETE. */
	CINATOKEN_ADMIN_KEYS_REQUIRE_REVISION?: string;
	/** Exact `true` requires reviewed revisions and operator reasons for Shared Keys governance. */
	CINATOKEN_ADMIN_SHARED_KEYS_REQUIRE_REVISION?: string;
	/** Exact true requires a complete family read-set version for generic Tools writes. */
	CINATOKEN_ADMIN_TOOLS_REQUIRE_VERSION?: string;
	/** Exact true requires expected_route_policy for model policy PATCH after old writers are drained. */
	CINATOKEN_ADMIN_MODELS_REQUIRE_ROUTE_POLICY_PRECONDITION?: string;
	CINATOKEN_ADMIN_DATA_POLICIES_REQUIRE_PRECONDITION?: string;
	CINATOKEN_OIDC_CLIENT_ID?: string;
	CINATOKEN_REQUIRED_ROLES?: string;
	CINATOKEN_OIDC_CLIENT_SECRET?: string;
	CINATOKEN_OIDC_BRIDGE_SECRET?: string;
	CINATOKEN_OIDC_TRANSACTION_SECRET?: string;
	CINATOKEN_IDENTITY_EVENTS_SECRET?: string;
	CINASEEK_ORIGIN?: string;
	CINASEEK_SERVICE_SECRET?: string;
	CINASEEK_CHAT_ENABLED?: string;
	CINAAUTH_ORGANIZATION_ADMIN_ROLES?: string;
	SHARED_KEY_ENCRYPTION_SECRET?: string;
	/** Review-only seller statistics reader; exact opt-in, default off. */
	SHARED_KEY_CREDITED_USAGE_READER?: string;
	/** Seller-only signed statistics route; exact review opt-in, default off. */
	SIGNED_SELLER_STATS_READER?: string;
	/** Review-only independent seller claim issuer and dedicated reader binding. */
	STATS_CLAIM_ISSUER?: Fetcher;
	STATS_READER_HYPERDRIVE?: HyperdriveBinding;
	DEEPSEEK_API_KEY?: string;
	CHAIN_JOBS?: Queue<ChainJobMessage>;
	/** Workers rate-limiting binding（wrangler.base.jsonc ratelimits）。认证失败限速；未注入时跳过。 */
	AUTH_RATE_LIMITER?: {
		limit(options: { key: string }): Promise<{ success: boolean }>;
	};
	/** 旧部署绑定名兼容；新部署统一使用 `AUTH_RATE_LIMITER`。 */
	RATE_LIMITER?: {
		limit(options: { key: string }): Promise<{ success: boolean }>;
	};
	/** Node / 自托管数据库使用 `DATABASE_URL`；Cloudflare Postgres 只使用 `HYPERDRIVE`。 */
	DATABASE_URL?: string;
	/** Node 下省略视为 `postgres`；Cloudflare 下省略保持 D1，显式 `postgres` 才切 Hyperdrive。 */
	DATABASE_DRIVER?: string;
	STORAGE_CONTEXT?: StorageContext;
	ADMIN_PRINCIPAL?: AdminPrincipal;
	/**
	 * Console 写 `/admin/access-keys` 的 CSRF：在 rewrite 前对原始浏览器 Request 判定。
	 * Hono 不得只用 rewrite 后的 Origin / `c.req.url.origin`（可能被剥掉或变成内部 host）。
	 */
	ADMIN_CSRF_SAME_ORIGIN?: boolean;
	/** Comma-separated exact provider kind names for disabling model-list refresh. */
	PROVIDER_MODEL_DISCOVERY_DISABLED_KINDS?: string;
	/** Node 自定义 HTTP 入口注入：调试台实时 WS 用 `ws` 桥上游。 */
	NODE_PLAYGROUND_REALTIME_DISPATCH?: PlaygroundRealtimeNodeDispatch;
};

export type AdminEnv = {
	Bindings: AdminBindings;
	Variables: {
		repositories: GatewayRepositories;
		principal: AdminPrincipal;
	};
};

import type { CatalogEnv } from '@/lib/catalog/catalog-config';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type { StorageContext } from '@octafuse/core';
import type { AdminBindings } from '@/lib/admin-env';
import { getCloudflareEnv } from '@/lib/cloudflare';
import { resolveAdminStorageContext } from '@/lib/storage-context';

interface RequestWithCloudflare extends Request {
	ctx?: { cloudflare?: { env?: CloudflareEnv } };
	env?: CloudflareEnv;
}

export async function resolveAdminRequestRuntime(request?: Request): Promise<{
	bindings: AdminBindings;
	storage: StorageContext;
	ctx?: ExecutionContext;
}> {
	let env: CloudflareEnv | undefined;
	let ctx: ExecutionContext | undefined;
	let hasCloudflareContext = false;
	try {
		const cf = getCloudflareContext();
		env = cf.env as CloudflareEnv;
		ctx = cf.ctx;
		hasCloudflareContext = true;
	} catch {
		env = getCloudflareEnv(request);
	}

	const requestEnv = request as RequestWithCloudflare | undefined;
	const cloudflareRuntime =
		hasCloudflareContext ||
		Boolean(
			env?.DB ||
				env?.HYPERDRIVE ||
				env?.ASSETS ||
				requestEnv?.ctx?.cloudflare?.env ||
				requestEnv?.env?.DB ||
				requestEnv?.env?.HYPERDRIVE ||
				requestEnv?.env?.ASSETS
		);

	const catalogEnv = cloudflareRuntime ? (env as CatalogEnv | undefined) : (process.env as CatalogEnv);
	const bindings: AdminBindings = {
		CATALOG_BASE_URL: catalogEnv?.CATALOG_BASE_URL,
		CATALOG_TIMEOUT_MS: catalogEnv?.CATALOG_TIMEOUT_MS,
		CATALOG_TTL_MS: catalogEnv?.CATALOG_TTL_MS,
		DB: env?.DB,
		HYPERDRIVE: env?.HYPERDRIVE,
		ASSETS: env?.ASSETS,
		CINAAUTH_AUTH_SERVICE: env?.CINAAUTH_AUTH_SERVICE,
		CINAAUTH_ISSUER: env?.CINAAUTH_ISSUER,
		CINAAUTH_ACCOUNT_ORIGIN: env?.CINAAUTH_ACCOUNT_ORIGIN,
		CINATOKEN_APP_ORIGIN: env?.CINATOKEN_APP_ORIGIN,
		CINATOKEN_ADMIN_CONFIG_REQUIRE_REVISION: cloudflareRuntime
			? (
					env as
						| { CINATOKEN_ADMIN_CONFIG_REQUIRE_REVISION?: string }
						| undefined
			  )?.CINATOKEN_ADMIN_CONFIG_REQUIRE_REVISION
			: process.env.CINATOKEN_ADMIN_CONFIG_REQUIRE_REVISION,
		CINATOKEN_ADMIN_KEYS_REQUIRE_REVISION: cloudflareRuntime
			? (env as { CINATOKEN_ADMIN_KEYS_REQUIRE_REVISION?: string } | undefined)
					?.CINATOKEN_ADMIN_KEYS_REQUIRE_REVISION
			: process.env.CINATOKEN_ADMIN_KEYS_REQUIRE_REVISION,
		CINATOKEN_ADMIN_SHARED_KEYS_REQUIRE_REVISION: cloudflareRuntime
			? (
					env as
						| { CINATOKEN_ADMIN_SHARED_KEYS_REQUIRE_REVISION?: string }
						| undefined
			  )?.CINATOKEN_ADMIN_SHARED_KEYS_REQUIRE_REVISION
			: process.env.CINATOKEN_ADMIN_SHARED_KEYS_REQUIRE_REVISION,
		CINATOKEN_ADMIN_MODELS_REQUIRE_ROUTE_POLICY_PRECONDITION: cloudflareRuntime
			? (
					env as
						| {
								CINATOKEN_ADMIN_MODELS_REQUIRE_ROUTE_POLICY_PRECONDITION?: string;
						  }
						| undefined
			  )?.CINATOKEN_ADMIN_MODELS_REQUIRE_ROUTE_POLICY_PRECONDITION
			: process.env.CINATOKEN_ADMIN_MODELS_REQUIRE_ROUTE_POLICY_PRECONDITION,
		CINATOKEN_ADMIN_DATA_POLICIES_REQUIRE_PRECONDITION: cloudflareRuntime
			? (
					env as
						| { CINATOKEN_ADMIN_DATA_POLICIES_REQUIRE_PRECONDITION?: string }
						| undefined
			  )?.CINATOKEN_ADMIN_DATA_POLICIES_REQUIRE_PRECONDITION
			: process.env.CINATOKEN_ADMIN_DATA_POLICIES_REQUIRE_PRECONDITION,
		CINATOKEN_ADMIN_TOOLS_REQUIRE_VERSION: cloudflareRuntime
			? (env as { CINATOKEN_ADMIN_TOOLS_REQUIRE_VERSION?: string } | undefined)
					?.CINATOKEN_ADMIN_TOOLS_REQUIRE_VERSION
			: process.env.CINATOKEN_ADMIN_TOOLS_REQUIRE_VERSION,
		CINATOKEN_OIDC_CLIENT_ID: env?.CINATOKEN_OIDC_CLIENT_ID,
		CINATOKEN_REQUIRED_ROLES: env?.CINATOKEN_REQUIRED_ROLES,
		CINATOKEN_OIDC_CLIENT_SECRET: env?.CINATOKEN_OIDC_CLIENT_SECRET,
		CINATOKEN_OIDC_BRIDGE_SECRET: env?.CINATOKEN_OIDC_BRIDGE_SECRET,
		CINATOKEN_OIDC_TRANSACTION_SECRET: env?.CINATOKEN_OIDC_TRANSACTION_SECRET,
		CINATOKEN_IDENTITY_EVENTS_SECRET: env?.CINATOKEN_IDENTITY_EVENTS_SECRET,
		CINASEEK_ORIGIN: cloudflareRuntime ? env?.CINASEEK_ORIGIN : process.env.CINASEEK_ORIGIN,
		CINASEEK_SERVICE_SECRET: cloudflareRuntime ? env?.CINASEEK_SERVICE_SECRET : process.env.CINASEEK_SERVICE_SECRET,
		CINASEEK_CHAT_ENABLED: cloudflareRuntime ? env?.CINASEEK_CHAT_ENABLED : process.env.CINASEEK_CHAT_ENABLED,
		CINAAUTH_ORGANIZATION_ADMIN_ROLES: env?.CINAAUTH_ORGANIZATION_ADMIN_ROLES,
		SHARED_KEY_ENCRYPTION_SECRET:
			env?.SHARED_KEY_ENCRYPTION_SECRET ??
			process.env.SHARED_KEY_ENCRYPTION_SECRET,
		SHARED_KEY_CREDITED_USAGE_READER: cloudflareRuntime
			? (env as { SHARED_KEY_CREDITED_USAGE_READER?: string } | undefined)
					?.SHARED_KEY_CREDITED_USAGE_READER
			: process.env.SHARED_KEY_CREDITED_USAGE_READER,
		SIGNED_SELLER_STATS_READER: cloudflareRuntime
			? (env as { SIGNED_SELLER_STATS_READER?: string } | undefined)
					?.SIGNED_SELLER_STATS_READER
			: process.env.SIGNED_SELLER_STATS_READER,
		STATS_CLAIM_ISSUER: cloudflareRuntime
			? (env as { STATS_CLAIM_ISSUER?: Fetcher } | undefined)
					?.STATS_CLAIM_ISSUER
			: undefined,
		STATS_READER_HYPERDRIVE: cloudflareRuntime
			? (
					env as
						| { STATS_READER_HYPERDRIVE?: { connectionString: string } }
						| undefined
			  )?.STATS_READER_HYPERDRIVE
			: undefined,
		DEEPSEEK_API_KEY: env?.DEEPSEEK_API_KEY ?? process.env.DEEPSEEK_API_KEY,
		CHAIN_JOBS: env?.CHAIN_JOBS,
		AUTH_RATE_LIMITER: env?.AUTH_RATE_LIMITER,
		DATABASE_URL: cloudflareRuntime ? undefined : process.env.DATABASE_URL,
		DATABASE_DRIVER: cloudflareRuntime
			? (env as { DATABASE_DRIVER?: string } | undefined)?.DATABASE_DRIVER
			: process.env.DATABASE_DRIVER,
		PROVIDER_MODEL_DISCOVERY_DISABLED_KINDS: cloudflareRuntime
			? (env as { PROVIDER_MODEL_DISCOVERY_DISABLED_KINDS?: string } | undefined)?.PROVIDER_MODEL_DISCOVERY_DISABLED_KINDS
			: process.env.PROVIDER_MODEL_DISCOVERY_DISABLED_KINDS,
	};
	const storage = await resolveAdminStorageContext(
		bindings,
		cloudflareRuntime ? "cloudflare" : "node"
	);
	return { bindings, storage, ctx };
}

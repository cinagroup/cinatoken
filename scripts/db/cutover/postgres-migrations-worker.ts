import postgres from 'postgres';
import { isDiagnosticRequestAuthorized } from './diagnostic-auth';
import { grantPostgresRuntime } from './grant-postgres-runtime';
import { GATEWAY_MIGRATOR_ROLE, GATEWAY_SCHEMA } from './provision-postgres-roles';
import migration0001 from '../../../packages/core/migrations-postgres/0001_baseline.sql';
import migration0002 from '../../../packages/core/migrations-postgres/0002_seed.sql';
import migration0003 from '../../../packages/core/migrations-postgres/0003_model_modalities_released.sql';
import migration0004 from '../../../packages/core/migrations-postgres/0004_provider_api_keys.sql';
import migration0005 from '../../../packages/core/migrations-postgres/0005_drop_providers_api_key.sql';
import migration0006 from '../../../packages/core/migrations-postgres/0006_upstream_trace_ids.sql';
import migration0007 from '../../../packages/core/migrations-postgres/0007_key_limits_and_sticky_config.sql';
import migration0008 from '../../../packages/core/migrations-postgres/0008_request_timing_metrics.sql';
import migration0009 from '../../../packages/core/migrations-postgres/0009_first_reasoning_token_ms.sql';
import migration0010 from '../../../packages/core/migrations-postgres/0010_models_max_tokens_nullable.sql';
import migration0011 from '../../../packages/core/migrations-postgres/0011_provider_endpoints.sql';
import migration0012 from '../../../packages/core/migrations-postgres/0012_drop_provider_base_url_columns.sql';
import migration0013 from '../../../packages/core/migrations-postgres/0013_request_log_image_billing.sql';
import migration0014 from '../../../packages/core/migrations-postgres/0014_request_log_audio_billing.sql';
import migration0015 from '../../../packages/core/migrations-postgres/0015_single_provider_key.sql';
import migration0016 from '../../../packages/core/migrations-postgres/0016_route_surfaces_pools.sql';
import migration0017 from '../../../packages/core/migrations-postgres/0017_gemini_models_generate.sql';
import migration0018 from '../../../packages/core/migrations-postgres/0018_route_pool_tier_strategies.sql';
import migration0019 from '../../../packages/core/migrations-postgres/0019_route_strategy_canonical_ids.sql';
import migration0020 from '../../../packages/core/migrations-postgres/0020_route_pool_sticky_routing.sql';
import migration0021 from '../../../packages/core/migrations-postgres/0021_route_strategy_display_ids.sql';
import migration0022 from '../../../packages/core/migrations-postgres/0022_request_log_audio_characters.sql';
import migration0023 from '../../../packages/core/migrations-postgres/0023_admin_access_identity.sql';
import migration0024 from '../../../packages/core/migrations-postgres/0024_drop_legacy_master_key_config.sql';
import migration0025 from '../../../packages/core/migrations-postgres/0025_user_audit_actor_index.sql';
import migration0026 from '../../../packages/core/migrations-postgres/0026_user_charged_cost_factors.sql';
import migration0027 from '../../../packages/core/migrations-postgres/0027_user_portal_shared_keys.sql';
import migration0028 from '../../../packages/core/migrations-postgres/0028_portal_marketplace_config.sql';
import migration0029 from '../../../packages/core/migrations-postgres/0029_portal_integer_ledger.sql';
import migration0030 from '../../../packages/core/migrations-postgres/0030_chain_job_transactions.sql';
import migration0031 from '../../../packages/core/migrations-postgres/0031_ledger_integrity_guards.sql';
import migration0032 from '../../../packages/core/migrations-postgres/0032_key_hash_lookup.sql';
import migration0033 from '../../../packages/core/migrations-postgres/0033_gateway_key_secret_removal.sql';
import migration0034 from '../../../packages/core/migrations-postgres/0034_public_model_daily_stats.sql';
import migration0035 from '../../../packages/core/migrations-postgres/0035_request_presets.sql';
import migration0036 from '../../../packages/core/migrations-postgres/0036_guardrails.sql';
import migration0037 from '../../../packages/core/migrations-postgres/0037_route_data_policies.sql';
import migration0038 from '../../../packages/core/migrations-postgres/0038_organization_identity_projection.sql';
import migration0039 from '../../../packages/core/migrations-postgres/0039_guardrail_budget_reservations.sql';
import migration0040 from '../../../packages/core/migrations-postgres/0040_user_budget_reservations.sql';
import migration0041 from '../../../packages/core/migrations-postgres/0041_workspaces.sql';
import migration0042 from '../../../packages/core/migrations-postgres/0042_gateway_keys_workspace.sql';
import migration0043 from '../../../packages/core/migrations-postgres/0043_workspace_presets_guardrails.sql';
import migration0044 from '../../../packages/core/migrations-postgres/0044_route_routing_metadata.sql';
import migration0045 from '../../../packages/core/migrations-postgres/0045_route_data_policy_subject_fingerprint.sql';
import migration0046 from '../../../packages/core/migrations-postgres/0046_model_endpoints.sql';
import migration0047 from '../../../packages/core/migrations-postgres/0047_model_endpoint_route_subject_fingerprint.sql';
import migration0048 from '../../../packages/core/migrations-postgres/0048_model_endpoint_audio_capabilities.sql';
import migration0049 from '../../../packages/core/migrations-postgres/0049_model_endpoint_evidence_ledger.sql';
import migration0050 from '../../../packages/core/migrations-postgres/0050_management_api_keys.sql';
import migration0051 from '../../../packages/core/migrations-postgres/0051_gateway_key_expiry.sql';
import migration0052 from '../../../packages/core/migrations-postgres/0052_gateway_key_limits.sql';
import migration0053 from '../../../packages/core/migrations-postgres/0053_workspace_budgets.sql';
import migration0054 from '../../../packages/core/migrations-postgres/0054_generation_metadata_snapshots.sql';
import migration0055 from '../../../packages/core/migrations-postgres/0055_request_session_id.sql';
import migration0056 from '../../../packages/core/migrations-postgres/0056_generation_feedback.sql';
import migration0057 from '../../../packages/core/migrations-postgres/0057_guardrail_assignment_management_source.sql';
import migration0058 from '../../../packages/core/migrations-postgres/0058_workspace_default_guardrails.sql';
import migration0059 from '../../../packages/core/migrations-postgres/0059_account_default_guardrails.sql';
import migration0060 from '../../../packages/core/migrations-postgres/0060_provider_attempt_availability.sql';
import migration0061 from '../../../packages/core/migrations-postgres/0061_public_model_total_tokens.sql';
import migration0062 from '../../../packages/core/migrations-postgres/0062_generation_service_tier.sql';
import migration0063 from '../../../packages/core/migrations-postgres/0063_private_byok.sql';
import migration0064 from '../../../packages/core/migrations-postgres/0064_byok_always_use_for_provider.sql';
import migration0065 from '../../../packages/core/migrations-postgres/0065_guardrail_budget_settlement_basis.sql';
import migration0066 from '../../../packages/core/migrations-postgres/0066_workspace_budget_usage_index.sql';
import migration0067 from '../../../packages/core/migrations-postgres/0067_batch_jobs.sql';
import migration0068 from '../../../packages/core/migrations-postgres/0068_function_schema_resolution.sql';
import migration0069 from '../../../packages/core/migrations-postgres/0069_recovery_dispatch_intents.sql';
import migration0070 from '../../../packages/core/migrations-postgres/0070_recovery_settlement_facts.sql';
import migration0071 from '../../../packages/core/migrations-postgres/0071_recovery_jobs.sql';
import migration0072 from '../../../packages/core/migrations-postgres/0072_recovery_commit_receipts.sql';
import migration0073 from '../../../packages/core/migrations-postgres/0073_recovery_api_key_workspace_lock.sql';
import migration0074 from '../../../packages/core/migrations-postgres/0074_config_change_audit.sql';
import migration0075 from '../../../packages/core/migrations-postgres/0075_system_config_revision.sql';
import migration0076 from '../../../packages/core/migrations-postgres/0076_user_audit_export_order_index.sql';
import migration0077 from '../../../packages/core/migrations-postgres/0077_admin_access_key_audit.sql';
import migration0078 from '../../../packages/core/migrations-postgres/0078_shared_key_earnings_history_guard.sql';
import migration0079 from '../../../packages/core/migrations-postgres/0079_admin_shared_key_audit.sql';
import migration0080 from '../../../packages/core/migrations-postgres/0080_admin_shared_key_actor_bounds.sql';
import migration0081 from '../../../packages/core/migrations-postgres/0081_tools_config_group_audit.sql';
import migration0082 from '../../../packages/core/migrations-postgres/0082_user_wallet_credit.sql';
import migration0083 from '../../../packages/core/migrations-postgres/0083_key_rate_limit_and_ingress.sql';
import migration0084 from '../../../packages/core/migrations-postgres/0084_provider_kind.sql';
import migration0086 from '../../../packages/core/migrations-postgres/0086_catalog_notes.sql';
import migration0087 from '../../../packages/core/migrations-postgres/0087_split_audio_adapter_families.sql';
import migration0088 from '../../../packages/core/migrations-postgres/0088_request_log_provider_index.sql';
import migration0089 from '../../../packages/core/migrations-postgres/0089_sticky_binding_affinity_key.sql';
import migration0090 from '../../../packages/core/migrations-postgres/0090_oauth_access_tokens.sql';
import migration0091 from '../../../packages/core/migrations-postgres/0091_oauth_authorization_server.sql';
import migration0092 from '../../../packages/core/migrations-postgres/0092_oauth_client_credentials.sql';
import migration0093 from '../../../packages/core/migrations-postgres/0093_provider_custom_params.sql';
import migration0094 from '../../../packages/core/migrations-postgres/0094_tools_deepseek_audit.sql';
import migration0095 from '../../../packages/core/migrations-postgres/0095_application_grants.sql';
import migration0085 from '../../../packages/core/migrations-postgres/0085_mcp_servers.sql';

interface MigrationEnv {
	MIGRATOR_HYPERDRIVE: { readonly connectionString: string };
	PREFLIGHT_TOKEN?: string;
}

const MIGRATION_LOCK_KEY = 746923551;
const MIGRATIONS = [
	['0001_baseline.sql', migration0001],
	['0002_seed.sql', migration0002],
	['0003_model_modalities_released.sql', migration0003],
	['0004_provider_api_keys.sql', migration0004],
	['0005_drop_providers_api_key.sql', migration0005],
	['0006_upstream_trace_ids.sql', migration0006],
	['0007_key_limits_and_sticky_config.sql', migration0007],
	['0008_request_timing_metrics.sql', migration0008],
	['0009_first_reasoning_token_ms.sql', migration0009],
	['0010_models_max_tokens_nullable.sql', migration0010],
	['0011_provider_endpoints.sql', migration0011],
	['0012_drop_provider_base_url_columns.sql', migration0012],
	['0013_request_log_image_billing.sql', migration0013],
	['0014_request_log_audio_billing.sql', migration0014],
	['0015_single_provider_key.sql', migration0015],
	['0016_route_surfaces_pools.sql', migration0016],
	['0017_gemini_models_generate.sql', migration0017],
	['0018_route_pool_tier_strategies.sql', migration0018],
	['0019_route_strategy_canonical_ids.sql', migration0019],
	['0020_route_pool_sticky_routing.sql', migration0020],
	['0021_route_strategy_display_ids.sql', migration0021],
	['0022_request_log_audio_characters.sql', migration0022],
	['0023_admin_access_identity.sql', migration0023],
	['0024_drop_legacy_master_key_config.sql', migration0024],
	['0025_user_audit_actor_index.sql', migration0025],
	['0026_user_charged_cost_factors.sql', migration0026],
	['0027_user_portal_shared_keys.sql', migration0027],
	['0028_portal_marketplace_config.sql', migration0028],
	['0029_portal_integer_ledger.sql', migration0029],
	['0030_chain_job_transactions.sql', migration0030],
	['0031_ledger_integrity_guards.sql', migration0031],
	['0032_key_hash_lookup.sql', migration0032],
	['0033_gateway_key_secret_removal.sql', migration0033],
	['0034_public_model_daily_stats.sql', migration0034],
	['0035_request_presets.sql', migration0035],
	['0036_guardrails.sql', migration0036],
	['0037_route_data_policies.sql', migration0037],
	['0038_organization_identity_projection.sql', migration0038],
	['0039_guardrail_budget_reservations.sql', migration0039],
	['0040_user_budget_reservations.sql', migration0040],
	['0041_workspaces.sql', migration0041],
	['0042_gateway_keys_workspace.sql', migration0042],
	['0043_workspace_presets_guardrails.sql', migration0043],
	['0044_route_routing_metadata.sql', migration0044],
	['0045_route_data_policy_subject_fingerprint.sql', migration0045],
	['0046_model_endpoints.sql', migration0046],
	['0047_model_endpoint_route_subject_fingerprint.sql', migration0047],
	['0048_model_endpoint_audio_capabilities.sql', migration0048],
	['0049_model_endpoint_evidence_ledger.sql', migration0049],
	['0050_management_api_keys.sql', migration0050],
	['0051_gateway_key_expiry.sql', migration0051],
	['0052_gateway_key_limits.sql', migration0052],
	['0053_workspace_budgets.sql', migration0053],
	['0054_generation_metadata_snapshots.sql', migration0054],
	['0055_request_session_id.sql', migration0055],
	['0056_generation_feedback.sql', migration0056],
	['0057_guardrail_assignment_management_source.sql', migration0057],
	['0058_workspace_default_guardrails.sql', migration0058],
	['0059_account_default_guardrails.sql', migration0059],
	['0060_provider_attempt_availability.sql', migration0060],
	['0061_public_model_total_tokens.sql', migration0061],
	['0062_generation_service_tier.sql', migration0062],
	['0063_private_byok.sql', migration0063],
	['0064_byok_always_use_for_provider.sql', migration0064],
	['0065_guardrail_budget_settlement_basis.sql', migration0065],
	['0066_workspace_budget_usage_index.sql', migration0066],
	['0067_batch_jobs.sql', migration0067],
	['0068_function_schema_resolution.sql', migration0068],
	['0069_recovery_dispatch_intents.sql', migration0069],
	['0070_recovery_settlement_facts.sql', migration0070],
	['0071_recovery_jobs.sql', migration0071],
	['0072_recovery_commit_receipts.sql', migration0072],
	['0073_recovery_api_key_workspace_lock.sql', migration0073],
	['0074_config_change_audit.sql', migration0074],
	['0075_system_config_revision.sql', migration0075],
	['0076_user_audit_export_order_index.sql', migration0076],
	['0077_admin_access_key_audit.sql', migration0077],
	['0078_shared_key_earnings_history_guard.sql', migration0078],
	['0079_admin_shared_key_audit.sql', migration0079],
	['0080_admin_shared_key_actor_bounds.sql', migration0080],
	['0081_tools_config_group_audit.sql', migration0081],
	['0082_user_wallet_credit.sql', migration0082],
	['0083_key_rate_limit_and_ingress.sql', migration0083],
	['0084_provider_kind.sql', migration0084],
	['0085_mcp_servers.sql', migration0085],
	['0086_catalog_notes.sql', migration0086],
	['0087_split_audio_adapter_families.sql', migration0087],
	['0088_request_log_provider_index.sql', migration0088],
	['0089_sticky_binding_affinity_key.sql', migration0089],
	['0090_oauth_access_tokens.sql', migration0090],
	['0091_oauth_authorization_server.sql', migration0091],
	['0092_oauth_client_credentials.sql', migration0092],
	['0093_provider_custom_params.sql', migration0093],
	['0094_tools_deepseek_audit.sql', migration0094],
	['0095_application_grants.sql', migration0095],
] as const;

export default {
	async fetch(request: Request, env: MigrationEnv): Promise<Response> {
		if (request.method !== 'POST' || new URL(request.url).pathname !== '/migrate') {
			return new Response('Not found', { status: 404 });
		}
		if (!env.PREFLIGHT_TOKEN) {
			return Response.json({ ok: false, error: 'missing_preflight_token' }, { status: 503 });
		}
		if (!await isDiagnosticRequestAuthorized(request, env.PREFLIGHT_TOKEN)) {
			return new Response('Not found', { status: 404 });
		}
		if (!env.MIGRATOR_HYPERDRIVE?.connectionString) {
			return Response.json({ ok: false, error: 'missing_migrator_hyperdrive' }, { status: 503 });
		}

		const sql = postgres(env.MIGRATOR_HYPERDRIVE.connectionString, {
			max: 1,
			fetch_types: false,
			prepare: true,
			connect_timeout: 10,
			idle_timeout: 5,
			connection: { search_path: `${GATEWAY_SCHEMA}, public` },
		});
		let applied = 0;
		let skipped = 0;
		try {
			const [identity] = await sql<Array<{ user_name: string; owner_name: string | null }>>`
				SELECT current_user AS user_name,
					(SELECT owner.rolname
					 FROM pg_namespace AS namespace
					 JOIN pg_roles AS owner ON owner.oid = namespace.nspowner
					 WHERE namespace.nspname = ${GATEWAY_SCHEMA}) AS owner_name
			`;
			if (
				identity?.user_name !== GATEWAY_MIGRATOR_ROLE ||
				identity.owner_name !== GATEWAY_MIGRATOR_ROLE
			) {
				throw new Error('unexpected_migrator_identity_or_schema_owner');
			}

			await sql.begin(async (tx) => {
				await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;
				await tx`
					CREATE TABLE IF NOT EXISTS cinatoken_gateway.schema_migrations (
						version TEXT PRIMARY KEY,
						applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
					)
				`;
				const rows = await tx<Array<{ version: string }>>`
					SELECT version FROM cinatoken_gateway.schema_migrations
				`;
				const appliedVersions = new Set(rows.map((row) => row.version));
				for (const [version, migrationSql] of MIGRATIONS) {
					if (appliedVersions.has(version)) {
						skipped += 1;
						continue;
					}
					await tx.unsafe(migrationSql);
					await tx`
						INSERT INTO cinatoken_gateway.schema_migrations (version)
						VALUES (${version})
					`;
					applied += 1;
				}
			});

			await grantPostgresRuntime({
				DATABASE_URL: env.MIGRATOR_HYPERDRIVE.connectionString,
			});
			return Response.json({
				ok: true,
				role: GATEWAY_MIGRATOR_ROLE,
				schema: GATEWAY_SCHEMA,
				applied,
				skipped,
				total: MIGRATIONS.length,
				runtime_grants_applied: true,
			}, { headers: { 'Cache-Control': 'no-store' } });
		} catch (error) {
			console.error('cinatoken.postgres_migration_failed', {
				error: error instanceof Error ? error.message : 'unknown',
				applied,
				skipped,
			});
			return Response.json({ ok: false, error: 'postgres_migration_failed' }, { status: 502 });
		} finally {
			await sql.end({ timeout: 1 }).catch(() => undefined);
		}
	},
} satisfies {
	fetch(request: Request, env: MigrationEnv): Promise<Response>;
};

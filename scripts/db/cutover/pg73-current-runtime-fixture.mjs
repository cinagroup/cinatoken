// Test-only schema overlay for current repositories used by historical proposals.
// The PG73 migration corpus, ledger and proposal builders remain frozen. These
// additive runtime migrations are deliberately reported separately; this is not
// evidence that today's writer can run on an unexpanded PG73 production schema.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { grantPg73RuntimeFixture } from './pg73-native-fixture.mjs';

const schema = 'cinatoken_gateway';
const extensions = Object.freeze([
  '0082_user_wallet_credit.sql',
  '0083_key_rate_limit_and_ingress.sql',
  '0084_provider_kind.sql',
  '0086_catalog_notes.sql',
  '0089_sticky_binding_affinity_key.sql',
  '0090_oauth_access_tokens.sql',
  '0093_provider_custom_params.sql',
]);
const installed = new WeakMap();

async function requireOwnedMigrator(cluster, migrator) {
  assert.ok(cluster?.owned && Number.isSafeInteger(cluster.port));
  const [identity] = await migrator.unsafe(`SELECT current_user AS role, session_user AS login,
    pg_catalog.host(inet_server_addr()) AS host, inet_server_port() AS port, current_database() AS database`);
  const [owner] = await migrator.unsafe(`SELECT pg_catalog.pg_get_userbyid(nspowner) AS role
    FROM pg_catalog.pg_namespace WHERE nspname='cinatoken_gateway'`);
  assert.equal(owner?.role, 'cinatoken_gateway_migrator');
  assert.deepEqual(identity, { role: 'cinatoken_gateway_migrator', login: 'cinatoken_gateway_migrator',
    host: '127.0.0.1', port: cluster.port, database: 'postgres' });
}

export async function installPg73CurrentRuntimeFixture({ cluster, migrator }) {
  await requireOwnedMigrator(cluster, migrator);
  const [ledger] = await migrator.unsafe(`SELECT count(*)::int AS count,
    pg_catalog.md5(pg_catalog.string_agg(version,E'\\n' ORDER BY version COLLATE "C")) AS md5
    FROM ${schema}.schema_migrations`);
  assert.deepEqual(ledger, { count: 73, md5: 'ca1ea96a1b4bcd0675642f30dcf48042' });
  if (!installed.has(cluster)) {
    const sources = await Promise.all(extensions.map(async name => {
      const body = await readFile(new URL('../../../packages/core/migrations-postgres/' + name, import.meta.url), 'utf8');
      return { name, body, sha256: createHash('sha256').update(body).digest('hex') };
    }));
    await migrator.begin(async tx => {
      for (const source of sources) await tx.unsafe(source.body).simple();
    });
    installed.set(cluster, Object.freeze({ historicalLedger: 'PG73',
      runtimeSchemaExtensions: sources.map(({ name, sha256 }) => ({ name, sha256 })),
      productionMigrationProof: false }));
  }
  return installed.get(cluster);
}

export async function grantPg73CurrentRuntimeFixture({ cluster, migrator, migratorUrl }) {
  // Retains the original owned-target, schema-owner and exact ledger checks.
  await grantPg73RuntimeFixture({ cluster, migrator, migratorUrl });
  const alreadyInstalled = installed.has(cluster);
  const result = await installPg73CurrentRuntimeFixture({ cluster, migrator });
  // Reconcile only the fixture runtime after the new columns/tables exist.
  if (!alreadyInstalled) await grantPg73RuntimeFixture({ cluster, migrator, migratorUrl });
  return result;
}

export async function grantCurrentRecoveryWalletFixture({ cluster, migrator }) {
  await requireOwnedMigrator(cluster, migrator);
  assert.ok(installed.has(cluster), 'Current runtime schema overlay must be installed first');
  // The separately tested PG73 proposal has no wallet activation authority.
  // Extend only this isolated current-writer fixture, never its production plan.
  const role = 'cinatoken_gateway_financial_recovery_consumer';
  await migrator.unsafe(`GRANT SELECT (budget_max, wallet_spent)
    ON TABLE ${schema}.users TO ${role};
    GRANT SELECT (settled_wallet_micros)
    ON TABLE ${schema}.user_budget_reservations TO ${role};`).simple();
}

export async function grantCurrentBuyerWalletFixture({ cluster, migrator }) {
  await requireOwnedMigrator(cluster, migrator);
  assert.ok(installed.has(cluster), 'Current runtime schema overlay must be installed first');
  // Separately scoped fixture extension, not a change to the frozen buyer plan.
  const role = 'cinatoken_gateway_buyer_settlement';
  await migrator.unsafe(`GRANT SELECT (budget_max, wallet_spent)
    ON TABLE ${schema}.users TO ${role};
    GRANT SELECT (settled_wallet_micros)
    ON TABLE ${schema}.user_budget_reservations TO ${role};`).simple();
}

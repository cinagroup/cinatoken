// Current repositories need newer metadata columns, while the coinstallation
// proof pins the entire PG73 catalog. Keep that proof unchanged and mirror only
// routing rows into a separate, current-schema database in its owned cluster.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import postgres from 'postgres';
import { createPostgresStorageContext } from '../../../packages/core/src/storage/context.ts';
import { grantPostgresRuntime } from './grant-postgres-runtime.ts';

const fixtures = new WeakMap();
const tables = ['providers', 'models', 'route_pools', 'model_surfaces', 'model_routes',
  'model_endpoints', 'model_endpoint_routes', 'route_data_policies', 'system_config',
  'route_pool_sticky_bindings'];
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const clientOptions = { max: 1, prepare: false, fetch_types: false, connect_timeout: 3,
  idle_timeout: 0, max_lifetime: 0, backoff: false, onnotice() {} };

export function registerCurrentRoutingOracleFixture({ cluster, migrator, migratorUrl, runtimeUrl }) {
  assert.ok(!fixtures.has(migrator));
  for (const connection of [migratorUrl, runtimeUrl]) {
    const url = new URL(connection);
    assert.equal(url.hostname, '127.0.0.1'); assert.equal(Number(url.port), cluster.port);
    assert.equal(url.pathname, '/postgres');
  }
  const name = 'fixture_routing_oracle_' + randomUUID().replaceAll('-', '');
  let created = false, ready, target;
  const connections = new Set();
  function openTarget() {
    const url = new URL(migratorUrl); url.pathname = '/' + name;
    return postgres(url.href, clientOptions);
  }
  async function initialize() {
    const [identity] = await cluster.admin.unsafe("SELECT current_setting('data_directory') AS data");
    assert.equal(identity.data, cluster.data, 'Oracle must share only the fixture-owned cluster');
    await cluster.admin.unsafe(`CREATE DATABASE ${quote(name)} OWNER cinatoken_gateway_migrator TEMPLATE template0`);
    created = true;
    const url = new URL(migratorUrl); url.pathname = '/' + name;
    target = openTarget();
    await target.unsafe(`CREATE SCHEMA cinatoken_gateway AUTHORIZATION cinatoken_gateway_migrator;
      CREATE TABLE cinatoken_gateway.schema_migrations(version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now())`).simple();
    const directory = new URL('../../../packages/core/migrations-postgres/', import.meta.url);
    for (const migration of (await readdir(directory)).filter(n => /^\d{4}_[a-z0-9_]+\.sql$/.test(n)).sort()) {
      await target.begin(async tx => {
        await tx.unsafe(await readFile(new URL(migration, directory), 'utf8')).simple();
        await tx.unsafe('INSERT INTO cinatoken_gateway.schema_migrations(version) VALUES ($1)', [migration]);
      });
    }
    await grantPostgresRuntime({ DATABASE_URL: url.href });
  }
  async function synchronize() {
    await (ready ??= initialize());
    const snapshots = await migrator.begin(async tx => {
      await tx.unsafe('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const rows = [];
      for (const table of tables) {
        const columns = await tx.unsafe(`SELECT attname AS name FROM pg_catalog.pg_attribute
          WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`, ['cinatoken_gateway.' + table]);
        const data = await tx.unsafe(`SELECT row_to_json(t) AS row FROM cinatoken_gateway.${quote(table)} t`);
        rows.push({ table, columns: columns.map(c => c.name), data: data.map(r => r.row) });
      }
      return rows;
    });
    const writer = target ??= openTarget();
    try { await writer.begin(async tx => {
      const [database] = await tx.unsafe('SELECT current_database() AS name');
      assert.equal(database.name, name);
      await tx.unsafe(`TRUNCATE ${tables.map(t => 'cinatoken_gateway.' + quote(t)).join(',')} CASCADE`);
      for (const snapshot of snapshots) {
        if (!snapshot.data.length) continue;
        const columns = snapshot.columns.map(quote).join(',');
        // Bind text explicitly: plain postgres.js otherwise JSON-encodes strings again.
        await tx.unsafe(`INSERT INTO cinatoken_gateway.${quote(snapshot.table)} (${columns})
          SELECT ${columns} FROM jsonb_populate_recordset(NULL::cinatoken_gateway.${quote(snapshot.table)},$1::jsonb)`,
        [writer.typed(JSON.stringify(snapshot.data), 25)]);
      }
    }); } finally {
      // The owned cluster intentionally has a small connection budget. Do not
      // retain an idle copy writer during the subsequent native protocol tests.
      await writer.end({ timeout: 1 }); target = undefined;
    }
  }
  const fixture = {
    async open() {
      await synchronize();
      const url = new URL(runtimeUrl); url.pathname = '/' + name;
      const storage = await createPostgresStorageContext(url.href, clientOptions);
      connections.add(storage.client.raw);
      return { storage, synchronize };
    },
    async close() {
      fixtures.delete(migrator);
      await ready?.catch(() => {});
      await Promise.allSettled([...connections].map(raw => raw.end({ timeout: 1 })));
      await target?.end({ timeout: 1 });
      if (created) {
        assert.match(name, /^fixture_routing_oracle_[0-9a-f]{32}$/);
        await cluster.admin.unsafe(`DROP DATABASE ${quote(name)}`);
      }
    },
  };
  fixtures.set(migrator, fixture);
  return fixture;
}

export async function openCurrentRoutingOracleFixture({ auditor, runtimeConnectionString }) {
  const fixture = fixtures.get(auditor);
  if (fixture) return fixture.open();
  return { storage: await createPostgresStorageContext(runtimeConnectionString, clientOptions),
    synchronize: async () => {} };
}

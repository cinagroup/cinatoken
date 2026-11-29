import type { StorageContext } from '../../../packages/core/src/storage/context';
import type { PostgresDatabaseClient } from '../../../packages/core/src/storage/database-client';

type Sql = PostgresDatabaseClient['raw'];
type RoutingOracle = {
  storage: StorageContext;
  synchronize(): Promise<void>;
};

export function registerCurrentRoutingOracleFixture(input: {
  cluster: { port: number; data: string; admin: Sql };
  migrator: Sql;
  migratorUrl: string;
  runtimeUrl: string;
}): {
  open(): Promise<RoutingOracle>;
  close(): Promise<void>;
};

export function openCurrentRoutingOracleFixture(input: {
  auditor: Sql;
  runtimeConnectionString: string;
}): Promise<RoutingOracle>;

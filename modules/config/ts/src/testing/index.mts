// Test helpers of @launchwrighthq/config, exported as "@launchwrighthq/config/testing".
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { configTables } from '../schema.mts';
import type { ConfigRegistry } from '../services/registry.mts';
import { ConfigService, type ConfigServiceOptions } from '../services/service.mts';

/**
 * A started ConfigService on an in-memory PGlite with the config tables. No interval, no LISTEN.
 * Call `close()` after the test.
 */
export async function createTestConfig(
  registry: ConfigRegistry,
  opts: Partial<Omit<ConfigServiceOptions, 'db' | 'registry'>> = {},
): Promise<{ db: Db; config: ConfigService; close(): Promise<void> }> {
  const db = await createTestDb(configTables);
  const config = new ConfigService({ db, registry, machineId: 'test-machine', refreshMs: 0, ...opts });
  await config.start();
  return {
    db,
    config,
    async close() {
      await config.stop();
      await db.close();
    },
  };
}

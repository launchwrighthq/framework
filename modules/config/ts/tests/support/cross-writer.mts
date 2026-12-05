// The TS half of the cross-language test (modules/config/py/tests/integration/test_cross_language.py).
// Usage: node --import tsx cross-writer.mts <postgres url> <out dir> <name suffix>
// Creates the config tables under unique names, sets values through ConfigService, writes
// <out dir>/config.json with `lw config export`, and prints the table names as one JSON line.
import { createDb } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { configCommand, ConfigService, configTables } from '../../src/index.mts';
import { registry } from './registry.mts';

const [url, out, suffix] = process.argv.slice(2);
if (!url || !out || !suffix) throw new Error('usage: cross-writer.mts <postgres url> <out dir> <name suffix>');

const names = { overrides: `lwcfg_overrides_${suffix}`, audit: `lwcfg_audit_${suffix}` };

const lines: string[] = [];
const code = await configCommand.run(['export', '--out', 'config.json'], { cwd: out, out: (l) => lines.push(l), err: (l) => lines.push(l), registry });
if (code !== 0) throw new Error(`lw config export failed: ${lines.join('; ')}`);

const db = await createDb({ driver: 'pg', url, tables: { config: names } });
try {
  await createTables(db, configTables);
  const config = new ConfigService({ db, registry, machineId: 'ts-machine', refreshMs: 0 });
  await config.start();
  await config.set('abuse.signup_limit_per_hour', 30, 'ann', 'global limit');
  await config.set('abuse.signup_limit_per_hour', 40, 'ann', 'tenant limit', { scope: 'tenant', scopeId: 'tenant-a' });
  await config.set('feed.mode', 'fast', 'ann', 'python machine', { scope: 'machine', scopeId: 'py-machine' });
  await config.set('feed.banner', 'hello', 'ann', 'banner');
  await config.set('feed.limits', { min: 1, max: 5 }, 'ann', 'limits');
  await config.set('worker.concurrency', 8, 'ann', 'boot only');
  // A row that no writer can make through the service: Python must cache its error.
  await db.execute(
    sql.raw(`insert into "${names.overrides}" (key, scope, scope_id, value, updated_by, reason) values ('abuse.blocked_countries', 'global', '', '["USA"]', 'sql', 'bad row')`),
  );
  await config.stop();
  process.stdout.write(`${JSON.stringify(names)}\n`);
} finally {
  await db.close();
}

// The TS half of the cross-language test (modules/lora/py/tests/integration/test_cross_language.py).
// Usage: node --import tsx cross.mts setup <postgres url> <table>
//        node --import tsx cross.mts list <postgres url> <table> <tenant id>
// `setup` creates the catalog table under the given name with the SQL of `lw db diff`, then
// registers one system LoRA (approved), one LoRA of tenant A and one of tenant B.
// `list` prints the rows that the TS catalog gives in a tenant, as one JSON line.
import { buildSnapshot, createDb, diffSnapshots, EMPTY_SNAPSHOT } from '@launchwrighthq/db';
import { createPermissionRegistry, rbacPermissions, RbacStore } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { type Actor, loraPermissions, loras, LoraService } from '../../src/index.mts';

export const TENANT_A = '0190f0f0-0000-7000-8000-00000000000a';
export const TENANT_B = '0190f0f0-0000-7000-8000-00000000000b';

const [command, url, name, tenantId] = process.argv.slice(2);
if (!command || !url || !name) throw new Error('usage: cross.mts setup|list <postgres url> <table> [tenant id]');

const tables = { lora: { loras: name } };
const db = await createDb({ driver: 'pg', url, tables });
// A system actor holds every leaf, so the rbac tables are not needed.
const rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, loraPermissions]));
const catalog = new LoraService({ db, rbac });
const system = (tenant: string): Actor => ({ userId: 'system', tenantId: tenant, via: 'system' });
try {
  if (command === 'setup') {
    for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([loras], tables))) await db.execute(sql.raw(statement));
    const file = { sha256: 'd'.repeat(64), sizeBytes: 4096, trainer: 'ai-toolkit', meta: { steps: 2000 } };
    const sys = await catalog.register(system(TENANT_A), {
      ...file,
      owner: { kind: 'system' },
      name: 'house-style',
      baseModel: 'flux-dev',
      triggerWords: ['hstyle', 'house style'],
      storageKey: 'ffffffff-ffff-ffff-ffff-ffffffffffff/lora/house.safetensors',
    });
    await catalog.review(system(TENANT_A), sys.id, 'approved', 'seed');
    const a = await catalog.register(system(TENANT_A), { ...file, owner: { kind: 'tenant' }, name: 'brand-a', baseModel: 'sdxl', storageKey: `${TENANT_A}/lora/a.safetensors` });
    const b = await catalog.register(system(TENANT_B), { ...file, owner: { kind: 'tenant' }, name: 'brand-b', baseModel: 'sdxl', storageKey: `${TENANT_B}/lora/b.safetensors` });
    process.stdout.write(`${JSON.stringify({ system: sys.id, a: a.id, b: b.id })}\n`);
  } else if (command === 'list') {
    if (!tenantId) throw new Error('list needs <tenant id>');
    process.stdout.write(`${JSON.stringify({ rows: await catalog.list(system(tenantId), { limit: 50 }) })}\n`);
  } else {
    throw new Error(`unknown command ${command}`);
  }
} finally {
  await db.close();
}

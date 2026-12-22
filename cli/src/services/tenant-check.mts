// The tenant rules of `lw check`, in a project with module `tenancy`: each product table says
// whether it belongs to tenants, and no SQL text names a tenant table outside a named helper.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { messageOf } from '@launchwrighthq/kernel';
import { snake } from '@launchwrighthq/kernel/text';
import type { ProjectFinding } from '../commands/check.mts';
import { configModules, hasRootObject } from '../config-edit.mts';
import { moduleKeyLiteral } from '../config-literal.mts';
import { PROJECT_MARKER } from '../project.mts';
import { declaredTables, type RawTableHit, rawTableHits } from './tenant-rules.mts';

const SCHEMA_FILE = /^packages\/db\/src\/schema\/[^/]+\.mts$/;
const TS_CODE = /\.(?:mts|cts|ts|tsx|mjs|js)$/;
const TEST_FOLDER = /(?:^|\/)tests\//;

type Renames = Record<string, Record<string, string> | undefined>;

/** True when the config text lists module `tenancy`. */
export function hasTenancy(configText: string): boolean {
  return hasRootObject(configText) && configModules(configText).includes('tenancy');
}

/** The physical name of a table under `db.tables`, by the default names of `@launchwrighthq/db`. */
function physicalName(module: string, key: string, renames: Renames): string {
  return renames[module]?.[key] ?? (module === 'app' ? snake(key) : `${snake(module)}_${snake(key)}`);
}

function readRenames(configText: string): { renames: Renames; findings: ProjectFinding[] } {
  try {
    return { renames: (moduleKeyLiteral(configText, 'db', 'tables') ?? {}) as Renames, findings: [] };
  } catch (cause) {
    const message = `cannot read db.tables, so SQL text is checked by the default table names: ${messageOf(cause)}`;
    return { renames: {}, findings: [{ file: PROJECT_MARKER, rule: 'db.tenant.raw', level: 'warning', message }] };
  }
}

function rawMessage({ line, table }: RawTableHit): string {
  if (table === undefined) return `line ${line}: the database client does not know the tables behind an existing() view, so it adds no tenant; wrap a view with no tenant table in sharedView(), and read any other view in rawInTenant(reason, fn)`;
  return `line ${line}: SQL text names tenant table ${table}, and the database client adds no tenant to it; use the query builder, or put the statement in rawInTenant(reason, fn) with its own tenant_id condition`;
}

/**
 * The findings `db.tenant.undeclared` and `db.tenant.raw` of the project files `files`. None
 * without module `tenancy`. The files of a `tests/` folder are not checked.
 */
export async function checkTenantTables(root: string, configText: string, files: string[]): Promise<ProjectFinding[]> {
  if (!hasTenancy(configText)) return [];
  const { renames, findings } = readRenames(configText);
  const tenantTables = new Set<string>();
  const code = files.filter((f) => TS_CODE.test(f) && !TEST_FOLDER.test(f));
  for (const file of code.filter((f) => SCHEMA_FILE.test(f))) {
    for (const t of declaredTables(file, await readFile(join(root, file), 'utf8'))) {
      if (t.tenant) tenantTables.add(physicalName(t.module, t.key, renames));
      if (t.tenant !== undefined) continue;
      findings.push({
        file,
        rule: 'db.tenant.undeclared',
        message: `line ${t.line}: table ${t.module}.${t.key} does not say whether it belongs to tenants; write { tenant: true } or { tenant: false } in its table() call`,
      });
    }
  }
  if (tenantTables.size === 0) return findings;
  for (const file of code) {
    const hits = rawTableHits(file, await readFile(join(root, file), 'utf8'), tenantTables, (module, key) => physicalName(module, key, renames));
    for (const hit of hits) findings.push({ file, rule: 'db.tenant.raw', message: rawMessage(hit) });
  }
  return findings;
}

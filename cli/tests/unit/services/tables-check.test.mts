import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkTablesPy, driftMessage } from '@launchwrighthq/db';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkProject } from '../../../src/commands/check.mts';
import { checkDbTables } from '../../../src/services/tables-check.mts';

const TABLES = 'packages/core/src/core/tables.py';
const python = async (_code: string, input: string): Promise<string> => `# ${(JSON.parse(input) as { tables: unknown[] }).tables.length} tables\n`;
const loadDb = async () => ({ checkTablesPy, driftMessage });

async function project(db: string, tablesPy?: string): Promise<string> {
  const root = await tmpDir();
  await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'tables', modules: { db: ${db} } };\n`);
  await mkdir(join(root, 'contracts/db'), { recursive: true });
  await writeFile(join(root, 'contracts/db/snapshot.json'), JSON.stringify({ version: 1, dialect: 'postgresql', tables: [{}, {}] }));
  if (tablesPy !== undefined) {
    await mkdir(join(root, 'packages/core/src/core'), { recursive: true });
    await writeFile(join(root, TABLES), tablesPy);
  }
  return root;
}

const configured = `{ url: env('DATABASE_URL'), python: { tables: '${TABLES}' } }`;

describe('checkDbTables', () => {
  it('reports db.tables.stale with the first differing line of tables.py', async () => {
    const root = await project(configured, '# 1 tables\n');
    expect(await checkDbTables(root, { loadDb, python })).toEqual([
      { file: TABLES, rule: 'db.tables.stale', message: `${TABLES} line 1: expected "# 2 tables", found "# 1 tables"; run lw db tables` },
    ]);
  });

  it('gives no finding for a current tables.py', async () => {
    expect(await checkDbTables(await project(configured, '# 2 tables\n'), { loadDb, python })).toEqual([]);
  });

  it('gives no finding and loads nothing without db.python.tables', async () => {
    const loads: string[] = [];
    const root = await project(`{ url: env('DATABASE_URL') }`);
    expect(await checkDbTables(root, { loadDb: async () => (loads.push('db'), loadDb()), python })).toEqual([]);
    expect(loads).toEqual([]);
  });

  it('warns when the project cannot load its db package', async () => {
    const loadDb = async (): Promise<never> => {
      throw new Error('cannot resolve @launchwrighthq/db');
    };
    expect(await checkDbTables(await project(configured, '# 2 tables\n'), { loadDb, python })).toEqual([
      { file: 'launchwright.config.ts', rule: 'db.tables.stale', level: 'warning', message: 'cannot check db.python.tables: cannot resolve @launchwrighthq/db' },
    ]);
  });

  it('makes lw check run the tables rule for a configured project', async () => {
    const findings = (await checkProject(await project(configured, '# 1 tables\n'))).filter((f) => f.rule === 'db.tables.stale');
    expect(findings).toHaveLength(1);
  });
});

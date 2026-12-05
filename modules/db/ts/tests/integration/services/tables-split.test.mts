// The split tables with the real renderer of launchwright.db, imported by Python.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '../../../src/services/snapshot.mts';
import { uvPython } from '../../../src/services/tables-py.mts';
import { splitTablesPy } from '../../../src/services/tables-split.mts';
import { SNAPSHOT_FIXTURE } from '../../support/paths.mts';

/** A folder of the uv workspace, where `uv run --no-sync` finds launchwright.db. */
const UV_FOLDER = resolve(import.meta.dirname, '../../../../py/tests/support');
const ARTICLES = join(import.meta.dirname, '../../support/project-files/schema/articles.mts');

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const IMPORT_CHECK = [
  'import sys',
  'sys.path.insert(0, sys.stdin.read())',
  'from pkg import db_tables',
  'from pkg.tables import articles, metadata',
  'fk = next(iter(articles.app_articles.foreign_keys))',
  'print(articles.metadata is metadata, db_tables.app_articles is articles.app_articles, fk.column.table.name, sorted(metadata.tables))',
].join('\n');

describe('splitTablesPy', () => {
  it('gives files that share one metadata, so a foreign key resolves across schema files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lw-db-split-'));
    dirs.push(root);
    const snapshot = JSON.parse(await readFile(SNAPSHOT_FIXTURE, 'utf8')) as Snapshot;
    const split = await splitTablesPy(snapshot, { cwd: UV_FOLDER, schemaFiles: [ARTICLES], run: uvPython });
    const pkg = join(root, 'pkg');
    await mkdir(join(pkg, 'tables'), { recursive: true });
    await writeFile(join(pkg, '__init__.py'), '');
    await writeFile(join(pkg, 'db_tables.py'), split.aggregate);
    for (const [file, text] of split.files) {
      await mkdir(dirname(join(pkg, file)), { recursive: true });
      await writeFile(join(pkg, file), text);
    }
    const out = await uvPython(IMPORT_CHECK, root, UV_FOLDER);
    expect(out.trim()).toBe("True True auth_users ['articles', 'auth_sessions', 'auth_users', 'countries']");
  });
});

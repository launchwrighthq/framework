import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkoutSchemas, staleDatabases, staleVhosts, type TestDatabaseRow } from '../../../src/services/gc.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

function row(name: string, checkout: string | null, schema: string): TestDatabaseRow {
  return { name, template: name.endsWith('_tpl'), comment: checkout === null ? null : JSON.stringify({ checkout, schema }) };
}

const live = new Set(['/repo/main', '/repo/feature']);
const exists = (path: string): boolean => live.has(path);

describe('staleDatabases', () => {
  it('drops the databases of a checkout that no longer exists', () => {
    const rows = [row('lwt_aaaaaaaa_11111111_tpl', '/repo/gone', '11111111'), row('lwt_aaaaaaaa_11111111_w1', '/repo/gone', '11111111')];
    expect(staleDatabases(rows, { exists })).toEqual([
      { name: 'lwt_aaaaaaaa_11111111_w1', template: 'lwt_aaaaaaaa_11111111_tpl', reason: 'removed' },
      { name: 'lwt_aaaaaaaa_11111111_tpl', template: 'lwt_aaaaaaaa_11111111_tpl', reason: 'removed' },
    ]);
  });

  it('drops a schema that the current checkout no longer produces', () => {
    const rows = [
      row('lwt_bbbbbbbb_11111111_tpl', '/repo/main', '11111111'),
      row('lwt_bbbbbbbb_11111111_w1', '/repo/main', '11111111'),
      row('lwt_bbbbbbbb_22222222_tpl', '/repo/main', '22222222'),
    ];
    const stale = staleDatabases(rows, { exists, checkout: '/repo/main', current: new Set(['22222222']) });
    expect(stale.map((s) => [s.name, s.reason])).toEqual([
      ['lwt_bbbbbbbb_11111111_w1', 'schema'],
      ['lwt_bbbbbbbb_11111111_tpl', 'schema'],
    ]);
  });

  it('keeps every schema of another live checkout', () => {
    const rows = [row('lwt_cccccccc_11111111_tpl', '/repo/feature', '11111111')];
    expect(staleDatabases(rows, { exists, checkout: '/repo/main', current: new Set(['22222222']) })).toEqual([]);
  });

  it('drops a fresh clone of a removed checkout before its template', () => {
    const rows = [row('lwt_eeeeeeee_11111111_tpl', '/repo/gone', '11111111'), row('lwt_eeeeeeee_11111111_f0a1b2c3d', null, '11111111')];
    expect(staleDatabases(rows, { exists })).toEqual([
      { name: 'lwt_eeeeeeee_11111111_f0a1b2c3d', template: 'lwt_eeeeeeee_11111111_tpl', reason: 'removed' },
      { name: 'lwt_eeeeeeee_11111111_tpl', template: 'lwt_eeeeeeee_11111111_tpl', reason: 'removed' },
    ]);
  });

  it('keeps a fresh clone of a live checkout', () => {
    const rows = [row('lwt_ffffffff_11111111_tpl', '/repo/main', '11111111'), row('lwt_ffffffff_11111111_f0a1b2c3d', null, '11111111')];
    expect(staleDatabases(rows, { exists, checkout: '/repo/main', current: new Set(['11111111']) })).toEqual([]);
  });

  it('keeps a database whose comment names no checkout', () => {
    expect(staleDatabases([row('lwt_dddddddd_11111111_w1', null, '11111111')], { exists })).toEqual([]);
  });
});

describe('checkoutSchemas', () => {
  it('hashes each migration folder and the empty schema, outside dot folders and node_modules', async () => {
    const root = await tmpDir();
    for (const dir of ['packages/db/migrations', 'modules/db/fixtures/migrations', '.claude/worktrees/other/migrations', 'node_modules/x/migrations']) {
      await mkdir(join(root, dir), { recursive: true });
      await writeFile(join(root, dir, '0001_a.sql'), `create table "${dir.replaceAll('/', '_')}" ();\n`);
    }
    const hashes = await checkoutSchemas(root, async (folder) => (folder === undefined ? 'empty000' : folder.slice(root.length + 1)));
    expect([...hashes].sort()).toEqual(['empty000', 'modules/db/fixtures/migrations', 'packages/db/migrations']);
  });

  it('adds the tables schemas that the test files of the checkout used', async () => {
    const root = await tmpDir();
    const hashes = await checkoutSchemas(
      root,
      async () => 'empty000',
      async (checkout) => new Set(checkout === root ? ['tables01', 'tables02'] : []),
    );
    expect([...hashes].sort()).toEqual(['empty000', 'tables01', 'tables02']);
  });
});

describe('staleVhosts', () => {
  it('deletes the vhosts of runs that ended', () => {
    const alive = (pid: number): boolean => pid === 42;
    expect(staleVhosts(['/', 'lwt_p42_w1', 'lwt_p43_w1', 'lwt_p43_w2', 'other'], alive)).toEqual(['lwt_p43_w1', 'lwt_p43_w2']);
  });
});

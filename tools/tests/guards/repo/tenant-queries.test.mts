// A query of module source on a table with a tenant column has a tenant condition, or a line in
// tools/fixtures/tenant-queries/allowed.txt. The list only shrinks.
// The guard reads source, because no single run sees every query: devbox and CI run the tests of
// each module in their own step and shard, and carry a step whose inputs did not change. A runtime
// recorder there would report a stale line for each test that did not run, and miss each query
// that no test runs. The Db itself filters a `tenant: true` table, so the guard skips it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { ALLOW_LIST, compareAllowList, parseAllowList, unfilteredQueries } from '../../../repo/tenant-queries.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'tenant-queries', 'planted');
const DEMO = 'modules/demo/ts/src/services/unfiltered.mts';

let tree: ReturnType<typeof compareAllowList> | undefined;
/** The findings of the tree against the allow list, computed once per file. */
const treeComparison = (): ReturnType<typeof compareAllowList> =>
  (tree ??= compareAllowList(unfilteredQueries(ROOT), parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8'))));

describe('unfilteredQueries', () => {
  it('finds each planted query without a tenant condition and passes the filtered ones', () => {
    expect(unfilteredQueries(PLANTED)).toEqual([
      `${DEMO} Notes.all count notes`,
      `${DEMO} Notes.drop delete notes`,
      `${DEMO} Notes.rename update notes`,
      `${DEMO} Notes.rename update notes`,
      `${DEMO} grouped sql notes`,
      `${DEMO} joined select notes,pages`,
      `${DEMO} readsById select notes`,
      'modules/shop/ts/src/report.mts report select notes',
    ]);
  });

  it('finds no unfiltered query in the tree beyond the allow list', () => {
    expect(treeComparison().unlisted.map((f) => `${f}: add a tenant condition`)).toEqual([]);
  });

  it('lists no stale line in the allow list', () => {
    expect(treeComparison().stale.map((f) => `${f}: no longer unfiltered; delete the line`)).toEqual([]);
  });
});

describe('compareAllowList', () => {
  it('reports a second equal query that has no line of its own', () => {
    const line = `${DEMO} Notes.rename update notes`;
    expect(compareAllowList([line, line], [line])).toEqual({ unlisted: [line], stale: [] });
  });

  it('reports a line whose query is gone as stale', () => {
    const line = `${DEMO} Notes.gone select notes`;
    expect(compareAllowList([], [line])).toEqual({ unlisted: [], stale: [line] });
  });
});

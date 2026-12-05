// No function of module or CLI source exceeds 150 lines.
// tools/fixtures/function-length/offenders.txt lists the functions that still do, until they are split.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { ALLOW_LIST, compareAllowList, formatEntry, LIMIT, longFunctions, parseAllowList } from '../../../repo/function-length.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'function-length', 'planted');

let tree: ReturnType<typeof compareAllowList> | undefined;
/** The long functions of the tree against the allow list, computed once per file. */
const treeComparison = (): ReturnType<typeof compareAllowList> =>
  (tree ??= compareAllowList(longFunctions(ROOT), parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8'))));

describe('longFunctions', () => {
  it('finds each planted function over the limit and passes one at the limit', () => {
    expect(longFunctions(PLANTED).map(formatEntry)).toEqual([
      'cli/src/long.mts:2 cliLongest 151',
      'modules/demo/py/src/launchwright/demo/services/long.py:5 Demo.longest 151',
      'modules/demo/ts/src/services/long.mts:2 longest 151',
      'modules/demo/ts/src/services/long.mts:305 arrow 152',
    ]);
  });

  it('finds no function over the limit in the tree beyond the allow list', () => {
    const { unlisted } = treeComparison();
    expect(unlisted.map((f) => `${formatEntry(f)}: over ${LIMIT} lines; split it`)).toEqual([]);
  });

  it('lists no stale entry in the allow list', () => {
    const { stale } = treeComparison();
    expect(stale.map((f) => `${formatEntry(f)}: no longer over ${LIMIT} lines; delete the line`)).toEqual([]);
  });

  it('reports a listed function at the limit as a stale entry', () => {
    const atLimit = parseAllowList('modules/demo/ts/src/services/long.mts:154 atLimit 150\n');
    expect(compareAllowList(longFunctions(PLANTED), atLimit).stale.map(formatEntry)).toEqual(['modules/demo/ts/src/services/long.mts:154 atLimit 150']);
  });
});

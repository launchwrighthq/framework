// No service class exceeds 300 lines beyond tools/fixtures/class-size/allowed.txt, and no chain of
// abstract classes of one module is deeper than 2. A split class composes its parts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { ALLOW_LIST, abstractChains, compareAllowList, formatEntry, LIMIT, longClasses, parseAllowList } from '../../../repo/class-size.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'class-size', 'planted');

describe('longClasses', () => {
  it('finds each planted service class over the limit, and passes one at the limit and a driver class', () => {
    expect(longClasses(PLANTED).map((c) => `${formatEntry(c)} ${c.length}`)).toEqual([
      'modules/demo/py/src/launchwright/demo/services/big.py Big 301',
      'modules/demo/ts/src/services/big.mts Big 301',
    ]);
  });

  it('finds no service class over the limit in the tree beyond the allow list, and no stale entry', () => {
    const { unlisted, stale } = compareAllowList(longClasses(ROOT), parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8')));
    expect(unlisted.map((c) => `${c.file}:${c.line} ${c.name}: ${c.length} lines, over ${LIMIT}; split it`)).toEqual([]);
    expect(stale.map((e) => `${e}: no longer over ${LIMIT} lines; delete the line`)).toEqual([]);
  });
});

describe('abstractChains', () => {
  it('finds the planted chain of 3 abstract classes and passes a chain of 2', () => {
    expect(abstractChains(PLANTED).map((c) => `${c.file}:${c.line} ${c.chain.join(' < ')}`)).toEqual(['modules/demo/ts/src/services/chain.mts:10 Leaf < Middle < Root']);
  });

  it('finds no abstract chain deeper than 2 in the services of the tree', () => {
    expect(abstractChains(ROOT).map((c) => `${c.file}:${c.line} ${c.chain.join(' < ')}`)).toEqual([]);
  });
});

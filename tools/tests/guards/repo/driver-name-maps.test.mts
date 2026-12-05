import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { ALLOW_LIST, compareAllowList, formatEntry, nameMaps, parseAllowList } from '../../../repo/driver-name-maps.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'driver-name-maps', 'planted');

describe('nameMaps', () => {
  it('finds each planted map keyed by driver name and passes the factory map of a Manager', () => {
    expect(nameMaps(PLANTED).map((m) => `${formatEntry(m)} ${m.kind} ${m.line}`)).toEqual([
      'modules/demo/ts/src/services/manager.mts STORE_URLS demo.store 7',
      'modules/demo/py/src/launchwright/demo/services/urls.py STORE_URL demo.store 3',
    ]);
  });

  it('finds no map keyed by driver name in the tree beyond the allow list, and no stale entry', () => {
    const { unlisted, stale } = compareAllowList(nameMaps(ROOT), parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8')));
    expect(unlisted.map((m) => `${m.file}:${m.line} ${m.name}: a map keyed by ${m.kind} driver names; ask the driver for the fact`)).toEqual([]);
    expect(stale.map((e) => `${e}: no longer a name map; delete the line`)).toEqual([]);
  });
});

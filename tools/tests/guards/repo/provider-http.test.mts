import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { ALLOW_LIST, compareAllowList, directCalls, parseAllowList } from '../../../repo/provider-http.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'provider-http', 'planted');

describe('directCalls', () => {
  it('finds a planted fetch call in a TS driver and an httpx call in a Python service', () => {
    expect(directCalls(PLANTED).map((c) => `${c.file}:${c.line}`)).toEqual([
      'modules/proxy/py/src/launchwright/proxy/services/http.py:6',
      'modules/payments/ts/src/drivers/payment/demo.mts:6',
    ]);
  });

  it('finds no direct provider call in the tree beyond the allow list, and no stale entry', () => {
    const { unlisted, stale, unexplained } = compareAllowList(directCalls(ROOT), parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8')));
    expect(unlisted.map((c) => `${c.file}:${c.line} ${c.text}: call the provider through providerRequest or provider_request`)).toEqual([]);
    expect(stale.map((f) => `${f}: no direct call is left; delete its line`)).toEqual([]);
    expect(unexplained).toEqual([]);
  });
});

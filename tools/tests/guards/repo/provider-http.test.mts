import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { ALLOW_LIST, compareAllowList, directCalls, parseAllowList, providerModules } from '../../../repo/provider-http.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'provider-http', 'planted');

describe('directCalls', () => {
  it('finds the planted direct calls in the drivers and services of every module with drivers', () => {
    expect(directCalls(PLANTED).map((c) => `${c.file}:${c.line}`)).toEqual([
      'modules/ai-media/py/src/launchwright/ai_media/services/http.py:5',
      'modules/gpu/py/src/launchwright/gpu/fleet/drivers/gpu_provider/raw.py:5',
      'modules/payments/ts/src/drivers/payment/demo.mts:6',
      'modules/proxy/py/src/launchwright/proxy/services/http.py:6',
      'modules/storage/ts/src/drivers/storage/raw.mts:3',
    ]);
  });

  it('takes the modules with a drivers folder in TS or Python and skips the others', () => {
    expect(providerModules(PLANTED)).toEqual(['ai-media', 'gpu', 'payments', 'proxy', 'storage']);
  });

  it('finds no direct provider call in the tree beyond the allow list, and no stale entry', () => {
    const { unlisted, stale, unexplained, deferred } = compareAllowList(directCalls(ROOT), parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8')));
    expect(unlisted.map((c) => `${c.file}:${c.line} ${c.text}: call the provider through providerRequest or provider_request`)).toEqual([]);
    expect(stale.map((f) => `${f}: no direct call is left; delete its line`)).toEqual([]);
    expect(unexplained).toEqual([]);
    expect(deferred).toEqual([]);
  });

  it('keeps the allow list at or below its size of 21 entries', () => {
    // The list only shrinks: lower this number when an entry goes, never raise it.
    expect(parseAllowList(readFileSync(join(ROOT, ALLOW_LIST), 'utf8')).size).toBeLessThanOrEqual(21);
  });
});

describe('compareAllowList', () => {
  it('reports an entry whose reason defers the move as deferred', () => {
    const calls = [{ file: 'modules/a/ts/src/services/x.mts', line: 3, text: 'fetch(url)' }];
    const allowed = parseAllowList('modules/a/ts/src/services/x.mts not moved yet: the client maps its own errors\n');
    expect(compareAllowList(calls, allowed).deferred).toEqual(['modules/a/ts/src/services/x.mts']);
  });
});

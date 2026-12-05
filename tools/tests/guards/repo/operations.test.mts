import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { checkAll, stubEntries } from '../../../repo/operations.mts';

const PLANTED = join(ROOT, 'tools', 'fixtures', 'operations', 'planted');

describe('operations contract', () => {
  it('fails on an unlisted public operation of either runtime, a stale entry, a missing reason and a stray file', () => {
    expect(checkAll(PLANTED).map((f) => `${f.module}: ${f.message}`)).toEqual([
      'demo: operation DEMO_TOKEN: ts only, with no reason; add the other runtime or a "reason"',
      'demo: operation sweep: py only, with reason no-such-id, which reasons.json does not define',
      'demo: operation closeLease: ts closeLease is not exported; fix or delete the entry',
      'demo: operation closeLease: py close_lease is not exported; fix or delete the entry',
      'demo: ts exports pruneRows, which contracts/operations/demo.json does not list; add an entry',
      'demo: py exports prune_rows, which contracts/operations/demo.json does not list; add an entry',
      'gone: contracts/operations/gone.json names a module that is not shared and has no surface; delete it',
    ]);
  });

  it('pairs an unlisted operation with the export of the other runtime that has its name', () => {
    expect(stubEntries(PLANTED, 'demo', 'shared').operations.pruneRows).toEqual({ ts: 'pruneRows', py: 'prune_rows' });
  });

  it('lists every public operation of each shared module and verify surface in the tree', () => {
    expect(checkAll(ROOT).map((f) => `${f.module}: ${f.message}`)).toEqual([]);
  });
});

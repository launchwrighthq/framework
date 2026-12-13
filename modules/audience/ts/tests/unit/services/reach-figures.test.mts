import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reachCounts, reachFigures } from '../../../src/services/reach-figures.mts';
import { FACTS, type ReachStore, reachStore, TENANT } from '../../support/reach.mts';

let s: ReachStore;
beforeEach(async () => {
  s = await reachStore();
});
afterEach(async () => {
  await s.db.close();
});

describe('reachCounts', () => {
  it('counts each reach row, each Telegram state and the push prompt outcomes', async () => {
    const counts = await reachCounts(s.db, { notify: FACTS, telegram: true });
    expect(counts[TENANT]).toEqual({
      channels: { telegram: 2, webpush: 1, email: 2, 'all-off': 1 },
      telegram: { started: 1, allowed: 1, none: 2 },
      prompt: { asked: 3, granted: 1, denied: 1 },
    });
  });

  it('leaves out the rows of the modules that are off', async () => {
    const on = { notify: null, telegram: false };
    const counts = await reachCounts(s.db, on);
    expect(reachFigures(counts, on, [TENANT])).toEqual({ channels: {}, telegram: null, prompt: null });
  });
});

describe('reachFigures', () => {
  it('sums the counts of the picked tenants only', async () => {
    const on = { notify: FACTS, telegram: true };
    const counts = await reachCounts(s.db, on);
    expect(reachFigures(counts, on, [TENANT]).channels).toEqual({ telegram: 2, webpush: 1, email: 2, 'all-off': 1 });
    expect(reachFigures(counts, on, ['0190f0f0-0000-7000-8000-000000000002']).channels).toEqual({ telegram: 0, webpush: 0, email: 0, 'all-off': 0 });
  });
});

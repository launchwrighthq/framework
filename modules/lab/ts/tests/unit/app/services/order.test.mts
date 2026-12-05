import { describe, expect, it } from 'vitest';
import { nestRounds, orderExperiments } from '../../../../src/app/services/order.mts';
import { makeSummary } from '../../../support/lab-api.mts';

describe('orderExperiments', () => {
  it('lists open experiments first and the newest change first in each group', () => {
    const list = [
      makeSummary({ slug: 'old-open', status: 'open', lastChange: '2026-11-01T00:00:00Z' }),
      makeSummary({ slug: 'picked', status: 'picked', lastChange: '2026-11-24T00:00:00Z' }),
      makeSummary({ slug: 'new-open', status: 'open', lastChange: '2026-11-20T00:00:00Z' }),
      makeSummary({ slug: 'uncommitted', status: 'open', lastChange: null }),
    ];
    expect(orderExperiments(list).map((e) => e.slug)).toEqual(['uncommitted', 'new-open', 'old-open', 'picked']);
  });
});

describe('nestRounds', () => {
  it('puts each earlier round under the round that follows it', () => {
    const list = [
      makeSummary({ slug: 'pricing', status: 'picked' }),
      makeSummary({ slug: 'feed', status: 'open', lastChange: '2026-11-01T00:00:00Z' }),
      makeSummary({ slug: 'pricing-2', status: 'open', follows: 'pricing', lastChange: '2026-11-22T00:00:00Z' }),
    ];
    expect(nestRounds(list).map((r) => [r.experiment.slug, r.depth])).toEqual([
      ['pricing-2', 0],
      ['pricing', 1],
      ['feed', 0],
    ]);
  });

  it('shows a round whose earlier round the list leaves out at the top', () => {
    const rows = nestRounds([makeSummary({ slug: 'pricing-2', follows: 'pricing' })]);
    expect(rows.map((r) => [r.experiment.slug, r.depth])).toEqual([['pricing-2', 0]]);
  });
});

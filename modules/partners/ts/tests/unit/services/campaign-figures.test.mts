import { describe, expect, it } from 'vitest';
import { cumulative, figuresOf, ltvByAge, networkOf, paybackDay } from '../../../src/services/campaign-figures.mts';

describe('figuresOf', () => {
  it('divides the spend to date by leads and payers and the return by the spend', () => {
    const f = figuresOf({ leads: 4, paying: 2, earnedMinor: 1500, netMinor: 3000 }, 1000);
    expect(f).toEqual({
      spendMinor: 1000,
      leads: 4,
      paying: 2,
      cplMinor: 250,
      cacMinor: 500,
      returnMinor: 1500,
      ltvMinor: 375,
      profitMinor: 500,
      roiBp: 5000,
      roasBp: 15000,
      our: { netMinor: 3000, netPerLeadMinor: 750, roasBp: 30000 },
    });
  });

  it('gives null for a ratio with a zero divisor', () => {
    const f = figuresOf({ leads: 0, paying: 0, earnedMinor: 0, netMinor: 0 }, 0);
    expect([f.cplMinor, f.cacMinor, f.ltvMinor, f.roiBp, f.roasBp]).toEqual([null, null, null, null, null]);
  });
});

describe('paybackDay', () => {
  it('takes the later crossing when earned falls below spend again', () => {
    const points = cumulative(
      '2026-12-01',
      '2026-12-04',
      [
        { day: '2026-12-01', usdMinor: 100 },
        { day: '2026-12-03', usdMinor: 100 },
      ],
      [
        { day: '2026-12-02', minor: 150 },
        { day: '2026-12-04', minor: 60 },
      ],
    );
    expect(points.map((p) => [p.spendMinor, p.earnedMinor])).toEqual([
      [100, 0],
      [100, 150],
      [200, 150],
      [200, 210],
    ]);
    expect(paybackDay(points)).toBe('2026-12-04');
  });

  it('gives null while earned stays below spend', () => {
    expect(paybackDay(cumulative('2026-12-01', '2026-12-02', [{ day: '2026-12-01', usdMinor: 100 }], [{ day: '2026-12-02', minor: 50 }]))).toBeNull();
  });
});

describe('ltvByAge', () => {
  it('counts only the leads that reached each age and their earnings within it', () => {
    const leads = [
      {
        day: '2026-12-01',
        earned: [
          { day: '2026-12-02', minor: 100 },
          { day: '2026-12-09', minor: 300 },
        ],
      },
      { day: '2026-12-10', earned: [{ day: '2026-12-10', minor: 50 }] },
    ];
    expect(ltvByAge(leads, '2026-12-12')).toEqual([
      { age: 1, leads: 2, ltvMinor: 75 },
      { age: 3, leads: 1, ltvMinor: 100 },
      { age: 7, leads: 1, ltvMinor: 100 },
    ]);
  });
});

describe('networkOf', () => {
  it('derives CTR, CPC, CPM and click to lead from the counted days', () => {
    const days = [{ day: '2026-12-01', usdMinor: 5000, impressions: 10_000, clicks: 200 }];
    expect(networkOf(days, 20, '2026-12-14')).toEqual({ impressions: 10_000, clicks: 200, ctrBp: 200, cpcMinor: 25, cpmMinor: 500, clickToLeadBp: 1000 });
  });

  it('gives null when no day carries network counts', () => {
    expect(networkOf([{ day: '2026-12-01', usdMinor: 5000, impressions: null, clicks: null }], 3, '2026-12-14')).toBeNull();
  });
});

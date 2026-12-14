import { describe, expect, it } from 'vitest';
import { daysFrom, evenSpread, isDay, rateDays, spentToDate } from '../../../src/services/campaign-spend.mts';
import { FakeRates } from '../../support/campaigns.mts';

describe('evenSpread', () => {
  it('gives the remainder to the earliest days so the days add up', () => {
    const days = evenSpread(1001n, daysFrom('2026-12-01', '2026-12-03'));
    expect(days).toEqual([
      { day: '2026-12-01', amountMinor: 334n },
      { day: '2026-12-02', amountMinor: 334n },
      { day: '2026-12-03', amountMinor: 333n },
    ]);
  });
});

describe('isDay', () => {
  it('accepts a real UTC day and refuses another form', () => {
    expect([isDay('2026-02-28'), isDay('2026-02-30'), isDay('2026-2-28')]).toEqual([true, false, false]);
  });
});

describe('rateDays', () => {
  it('takes the rate of the Friday before for a weekend day', async () => {
    const rates = new FakeRates().set('EUR', '2026-12-11', '1.05');
    const [sat] = await rateDays(rates, [{ day: '2026-12-12', currency: 'EUR', amountMinor: 10000n }], '2026-12-14');
    expect(sat).toMatchObject({ usdMinor: 10500, rate: '1.05', rateDay: '2026-12-11' });
  });

  it('leaves a day before every rate without USD and never converts it 1:1', async () => {
    const rates = new FakeRates().set('EUR', '2026-12-11', '1.05');
    const [early] = await rateDays(rates, [{ day: '2026-12-10', currency: 'EUR', amountMinor: 10000n }], '2026-12-14');
    expect(early).toMatchObject({ usdMinor: null, rate: null, rateDay: null });
  });

  it('keeps the rate of a day with the minor digits of its currency, such as 9 for TON', async () => {
    const rates = new FakeRates().set('TON', '2026-12-01', '5.4');
    // 12.5 TON at 5.4 USD each is 67.50 USD.
    const [ton] = await rateDays(rates, [{ day: '2026-12-02', currency: 'TON', amountMinor: 12_500_000_000n }], '2026-12-14');
    expect(ton).toMatchObject({ usdMinor: 6750, rate: '5.4', rateQuoted: 'usd_per_unit', rateDay: '2026-12-01' });
  });

  it('converts USD without a rate source and refuses another currency', async () => {
    const out = await rateDays(
      undefined,
      [
        { day: '2026-12-10', currency: 'USD', amountMinor: 500n },
        { day: '2026-12-10', currency: 'EUR', amountMinor: 500n },
      ],
      '2026-12-14',
    );
    expect(out.map((d) => d.usdMinor)).toEqual([500, null]);
  });

  it('prices a future day at the newest rate through today', async () => {
    const rates = new FakeRates().set('EUR', '2026-12-14', '1.1');
    const [later] = await rateDays(rates, [{ day: '2026-12-20', currency: 'EUR', amountMinor: 1000n }], '2026-12-14');
    expect(later).toMatchObject({ usdMinor: 1100, rateDay: '2026-12-14' });
  });
});

describe('spentToDate', () => {
  it('sums the spend of the days through today only', () => {
    expect(
      spentToDate(
        [
          { day: '2026-12-13', usdMinor: 100 },
          { day: '2026-12-14', usdMinor: 100 },
          { day: '2026-12-15', usdMinor: 100 },
        ],
        '2026-12-14',
      ),
    ).toBe(200);
  });
});

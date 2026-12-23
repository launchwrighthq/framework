// The boot of the money part: the payment feed binds by itself beside `payments`, and an app
// without a feed says so once in its log.
import { afterEach, describe, expect, it } from 'vitest';
import { PARTNER_PAYMENT_FEED } from '../../../src/index.mts';
import { PARTNER_LEDGER_RATES } from '../../../src/services/payouts-setup.mts';
import { type MoneyApp, moneyApp } from '../../support/money.mts';

let t: MoneyApp | undefined;

afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function boot(payments?: Record<string, unknown>): Promise<{ app: MoneyApp['app']; warnings: number }> {
  const lines: string[] = [];
  t = await moneyApp({ log: (line) => void lines.push(line), ...(payments ? { payments } : {}) });
  return { app: t.app, warnings: lines.filter((line) => line.includes('partners.payments.no_feed')).length };
}

describe('the payment feed at boot', () => {
  it('binds with the rates when the app runs payments, and logs nothing', async () => {
    const { app, warnings } = await boot({ default: 'fake', drivers: { fake: {} } });
    expect([app.has(PARTNER_PAYMENT_FEED), app.has(PARTNER_LEDGER_RATES), warnings]).toEqual([true, true, 0]);
  });

  it('logs once when no feed is bound', async () => {
    const { app, warnings } = await boot();
    expect([app.has(PARTNER_PAYMENT_FEED), warnings]).toEqual([false, 1]);
  });
});

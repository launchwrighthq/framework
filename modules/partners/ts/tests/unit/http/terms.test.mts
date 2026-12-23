// The landing access on the operator Terms card: the doors of the landing links and the templates of
// the builder of one partner, the sums that the server refuses, and the offers switch and caps.
import { auditLog } from '@launchwrighthq/audit';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LandingsApp, landingsApp } from '../../support/landings.mts';

let t: LandingsApp;
let token: string;

const terms = (json?: unknown) => t.call('/v1/console/partners/acme/terms', { token, ...(json !== undefined ? { json, method: 'PUT' } : {}) });

beforeEach(async () => {
  t = await landingsApp();
  await t.partner((await t.signUp('owner')).userId);
  const op = await t.signUp('operator');
  await t.grant(op.userId, ['partners.read', 'partners.write']);
  token = op.token;
});
afterEach(async () => {
  await t.close();
});

describe('PUT /v1/console/partners/:slug/terms', () => {
  it('gives every door and every template to a partner with no landing access set', async () => {
    expect((await (await terms()).json()).landing).toEqual({ doors: ['web', 'pwa', 'telegram'], templates: null, choices: { doors: ['web', 'pwa', 'telegram'], templates: [{ name: 'generic', label: 'Generic' }] } });
  });

  it('sets the doors and the templates of the landing access', async () => {
    const card = await (await terms({ landingDoors: ['telegram', 'web'], landingTemplates: ['generic'], reason: 'Telegram traffic' })).json();
    expect(card.landing).toMatchObject({ doors: ['web', 'telegram'], templates: ['generic'] });
    expect((await (await terms({ landingTemplates: null })).json()).landing).toMatchObject({ doors: ['web', 'telegram'], templates: null });
  });

  it('refuses a template that the app does not have and an empty door list', async () => {
    const unknown = await terms({ landingTemplates: ['missing'] });
    expect([unknown.status, (await unknown.json()).error.code]).toEqual([400, 'partners.terms.invalid']);
    expect((await terms({ landingDoors: [] })).status).toBe(400);
  });
});

describe('the sums on the Terms card', () => {
  it.each([{ goalPrices: { '1': '$5' } }, { goalPrices: { '1': null } }, { goalPrices: { '1': 1.5 } }, { goalPrices: { '1': -100 } }, { goalPrices: { first: 100 } }, { shareBp: 10_001 }, { shareBp: null }, { payoutDays: 3 }, { minRequestMinor: '50' }, { minRequestMinor: -1 }])(
    'refuses %j and writes no version',
    async (bad) => {
      expect((await terms({ model: 'cpa', ...bad })).status).toBe(400);
      expect((await (await terms()).json()).versions).toEqual([]);
    },
  );
});

describe('the offer terms on the Terms card', () => {
  it('gives the offers switch on and no caps to a new partner', async () => {
    expect((await (await terms()).json()).offers).toEqual({ on: true, lifetime: null, perDay: null, given: { lifetime: 0, lastDay: 0 } });
  });

  it('sets the switch and the caps, takes a cap away with null, and audits each change', async () => {
    const card = await (await terms({ offers: false, offersMax: 500, offersPerDay: 20, reason: 'Trial period' })).json();
    expect(card.offers).toMatchObject({ on: false, lifetime: 500, perDay: 20 });
    expect((await (await terms({ offersPerDay: null })).json()).offers).toMatchObject({ on: false, lifetime: 500, perDay: null });
    // The audit log keeps the fields that changed only.
    const rows = await t.db.select({ action: auditLog.action, after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'partners.terms.offers'));
    expect(rows.map((r) => r.after)).toEqual([
      { on: false, lifetime: 500, perDay: 20 },
      { perDay: null },
    ]);
  });

  it('refuses a cap below 1', async () => {
    expect((await terms({ offersMax: 0 })).status).toBe(400);
  });
});

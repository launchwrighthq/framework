// The landing access on the operator Terms card: the doors of the landing links and the templates of
// the builder of one partner.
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

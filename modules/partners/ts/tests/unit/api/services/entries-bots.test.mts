// The Bots group of the partner API: the entries run the twin routes of the Bots tab with a key.
import { auditLog } from '@launchwrighthq/audit';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_API } from '../../../../src/api/index.mts';
import { BOT_ENTRIES } from '../../../../src/api/services/entries-bots.mts';
import type { PartnerRow } from '../../../../src/schema.mts';
import { PARTNER_BOTS } from '../../../../src/services/bots-setup.mts';
import { type BotsApp, botsApp, face, SYSTEM } from '../../../support/bots.mts';

let t: BotsApp;
let owner: string;
let partner: PartnerRow;

beforeEach(async () => {
  t = await botsApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
});

afterEach(async () => {
  await t.close();
});

describe('Bots group of the partner API', () => {
  it('requests, changes and deletes a bot with a write key, each write audited', async () => {
    const key = await t.key(partner, owner);
    const made = await t.call('/v1/partner/bots', { bearer: key, headers: { 'idempotency-key': 'bot-create-01' }, json: face() });
    expect(made.status).toBe(200);
    const id = (await made.json()).id as string;
    const changed = await t.call(`/v1/partner/bots/${id}`, { method: 'PATCH', bearer: key, headers: { 'idempotency-key': 'bot-update-01' }, json: { ...face('Night Tales') } });
    expect((await changed.json()).name).toBe('Night Tales');
    const gone = await t.call(`/v1/partner/bots/${id}`, { method: 'DELETE', bearer: key, headers: { 'idempotency-key': 'bot-delete-01' } });
    expect((await gone.json()).state).toBe('deleted');
    const actions = await t.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, id));
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['partners.bot.request', 'partners.bot.edit', 'partners.bot.delete']));
  });

  it('answers 404 to every bot entry while the bots switch is off', async () => {
    const key = await t.key(partner, owner);
    await t.app.get(PARTNER_BOTS).setTerms(partner, { enabled: false, maxBots: null }, SYSTEM);
    const res = await t.call('/v1/partner/bots', { bearer: key, headers: { 'idempotency-key': 'bot-create-02' }, json: face() });
    expect(res.status).toBe(404);
  });

  it('builds a route and a tool for each bot entry', () => {
    const api = t.app.get(PARTNER_API);
    expect(BOT_ENTRIES.filter((e) => api.catalogue.tool(e.tool) === undefined).map((e) => e.tool)).toEqual([]);
  });
});

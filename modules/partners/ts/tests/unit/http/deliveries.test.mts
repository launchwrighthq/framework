// The twin routes of the Deliveries page and of the state chips of the Events page.
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN } from '../../../src/index.mts';
import { deliveries, facts, type PartnerRow } from '../../../src/schema.mts';
import { PARTNER_DELIVERIES } from '../../../src/services/integrations-tokens.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { Jar, tokenOf } from '../../support/app.mts';
import { type IntegrationsApp, integrationsApp, PARTNER_HOST, TENANT } from '../../support/integrations-app.mts';

let t: IntegrationsApp;
let partner: PartnerRow;
let jar: Jar;
beforeEach(async () => {
  t = await integrationsApp();
  ({ partner, jar } = await t.owner());
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string, json?: unknown) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}) });

async function failedDelivery(): Promise<{ id: string; factId: string }> {
  const { integration } = await (await kind('/integrations', { type: 'postbacks', name: 'Tracker', allLinks: true })).json();
  await kind(`/integrations/${integration.id}/postbacks`, { method: 'POST', url: 'https://track.example/pb', allEvents: true });
  const fact = await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: null, kind: 'link.clicked', subject: 'k:c-1', payload: { clickId: 'c-1' } });
  const id = t.queue.jobs[0]!.deliveryId;
  t.transport.answer({ kind: 'permanent', status: 410, error: 'HTTP 410 from track.example', response: { headers: { 'x-trace': 't-1' }, body: 'gone' } });
  await t.app.get(PARTNER_DELIVERIES).attempt(id);
  return { id, factId: fact!.id };
}

describe('GET /v1/partner-console/deliveries', () => {
  it('lists a failed delivery and shows its attempt with the answer in the drawer', async () => {
    const { id } = await failedDelivery();
    const list = await (await kind('/deliveries?outcome=failed')).json();
    expect(list).toMatchObject({ total: 1, pausedUntil: null, rows: [{ id, event: 'link.clicked', clickId: 'c-1', outcome: 'failed', postbackHost: 'track.example', attempts: 1 }] });
    const drawer = await (await kind(`/deliveries/${id}`)).json();
    expect(drawer.attempts).toEqual([expect.objectContaining({ n: 1, outcome: 'permanent', status: 410, responseHeaders: { 'x-trace': 't-1' }, responseBody: 'gone' })]);
  });

  it('gives a member who holds events.read alone the deliveries of events, and not the log', async () => {
    const { id } = await failedDelivery();
    const leaves = ['events.read'];
    const issued = (t.app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject: 'member' });
    const origin = 'https://app.example.com';
    const userId = (await t.app.get(AUTH).signIn('fake', { token: issued }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {} })).user.id;
    await t.app.get(PARTNER_MEMBERS).add(partner, { account: userId, permissions: leaves }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held: new Set(leaves) });
    jar = new Jar();
    await t.call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId)).url) }, jar });
    expect((await kind('/deliveries/of-events?factIds=x')).status).toBe(200);
    expect((await kind('/deliveries')).status).toBe(403);
    expect((await kind(`/deliveries/${id}`)).status).toBe(403);
  });
});

describe('the deliveries of payment facts', () => {
  it('leave the list and its total while the payments switch of the partner is off', async () => {
    const { id, factId } = await failedDelivery();
    await t.db.update(facts).set({ kind: 'user.paid' }).where(eq(facts.id, factId));
    await t.db.update(deliveries).set({ event: 'user.paid' }).where(eq(deliveries.id, id));
    expect(await (await kind('/deliveries')).json()).toMatchObject({ total: 0, rows: [] });
    const token = await t.operator(['partners.read']);
    expect(await (await t.call('/v1/console/partners/acme/deliveries', { token })).json()).toMatchObject({ total: 1, rows: [{ id, event: 'user.paid' }] });
  });
});

describe('POST /v1/partner-console/deliveries/:id/resend', () => {
  it('queues a failed delivery again and the chips of its fact show it retrying', async () => {
    const { id, factId } = await failedDelivery();
    expect(await (await kind(`/deliveries/${id}/resend`, {})).json()).toEqual({ queued: true });
    const chips = await (await kind(`/deliveries/of-events?factIds=${factId}`)).json();
    expect(chips.rows[factId]).toMatchObject([{ id, outcome: 'retrying' }]);
  });
});

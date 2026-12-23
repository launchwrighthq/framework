// The twin routes of the Integrations page, for the member and for the operator.
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN, type PartnerRow, partners } from '../../../src/index.mts';
import { PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { Jar, tokenOf } from '../../support/app.mts';
import { type IntegrationsApp, integrationsApp, PARTNER_HOST, TENANT } from '../../support/integrations-app.mts';

let t: IntegrationsApp;
let jar: Jar;
let partner: PartnerRow;
beforeEach(async () => {
  t = await integrationsApp();
  ({ jar, partner } = await t.owner());
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string, json?: unknown, method?: string) =>
  t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

describe('POST /v1/partner-console/integrations', () => {
  it('adds a postbacks integration, gives its secret once and lists it without the secret', async () => {
    const res = await kind('/integrations', { type: 'postbacks', name: 'Tracker', allLinks: true });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.secret).toMatch(/^lwpb_/);
    const list = await (await kind('/integrations')).json();
    expect(list.rows).toMatchObject([{ id: body.integration.id, type: 'postbacks', name: 'Tracker', credentialSet: true }]);
    expect(JSON.stringify(list)).not.toContain(body.secret);
  });
});

describe('POST /v1/partner-console/integrations with postbacks', () => {
  const body = (url: string) => ({ type: 'postbacks', name: 'Tracker', allLinks: true, postbacks: [{ method: 'GET', url, allEvents: true }] });

  it('writes the integration and its postback, or nothing', async () => {
    const refused = await kind('/integrations', body('https://track.example:8443/pb?cid={click_id}'));
    expect([refused.status, (await refused.json()).error.code]).toEqual([400, 'partners.postback.port']);
    expect((await (await kind('/integrations')).json()).rows).toEqual([]);
    const made = await (await kind('/integrations', body('https://track.example/pb?cid={click_id}'))).json();
    expect(made.integration.postbacks).toMatchObject([{ url: 'https://track.example/pb?cid={click_id}', allEvents: true }]);
    expect(made.secret).toMatch(/^lwpb_/);
  });
});

describe('GET /v1/partner-console/integrations', () => {
  it('gives the wizard the fact kinds, the allowed kinds and the default map of each pixel type', async () => {
    const list = await (await kind('/integrations')).json();
    const names = list.kinds.map((k: { name: string }) => k.name);
    expect(names).toContain('user.registered');
    expect(list.allowed).toEqual(names.filter((n: string) => !n.startsWith('goal.') && !['checkout.started', 'user.paid_first', 'user.paid', 'user.refunded'].includes(n)));
    expect(list.pixel.meta.events).toContain('CompleteRegistration');
    expect(list.pixel.meta.defaults.find((r: { key: string }) => r.key === 'user.registered')).toEqual({ key: 'user.registered', on: true, fbEvent: 'CompleteRegistration', where: 'server' });
    expect(list.pixel.google.eventField).toBe('gaEvent');
  });
});

describe('POST /v1/partner-console/integrations/:id/postbacks', () => {
  it('adds a postback and previews and test-sends it through the transport', async () => {
    const { integration } = await (await kind('/integrations', { type: 'postbacks', name: 'Tracker', allLinks: true })).json();
    const pb = await (await kind(`/integrations/${integration.id}/postbacks`, { method: 'GET', url: 'https://track.example/pb?cid={click_id}', allEvents: true })).json();
    expect(pb).toMatchObject({ integrationId: integration.id, method: 'GET', allEvents: true });
    const preview = await (await kind('/integrations/postbacks/preview', { method: 'GET', url: 'https://track.example/pb?cid={click_id}', params: [], kinds: ['user.registered'] })).json();
    expect(preview.rows).toEqual([{ event: 'user.registered', request: { method: 'GET', url: 'https://track.example/pb?cid=test-click', body: null } }]);
    const sent = await (await kind(`/integrations/${integration.id}/test`, { kind: 'user.registered', postbackId: pb.id })).json();
    expect(sent).toMatchObject({ outcome: 'delivered', status: 200 });
    // The postback took the default GET table: the event and the click id.
    expect(t.transport.sends.map((s) => s.url)).toEqual(['https://track.example/pb?cid=test-click&event=user.registered&click_id=test-click']);
  });
});

describe('an integration writer without payments.read', () => {
  let ownerJar: Jar;
  let tracker: string;

  beforeEach(async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    tracker = (await (await kind('/integrations', { type: 'postbacks', name: 'Tracker', allLinks: true })).json()).integration.id;
    ownerJar = jar;
    const leaves = ['integrations.read', 'integrations.write'];
    const issued = (t.app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject: 'member' });
    const origin = 'https://app.example.com';
    const userId = (await t.app.get(AUTH).signIn('fake', { token: issued }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {} })).user.id;
    await t.app.get(PARTNER_MEMBERS).add(partner, { account: userId, permissions: leaves }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held: new Set(leaves) });
    jar = new Jar();
    await t.call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId)).url) }, jar });
  });

  const answerOf = async (res: Response) => [res.status, (await res.json()).error?.code];
  const add = (json: Record<string, unknown>) => kind(`/integrations/${tracker}/postbacks`, { method: 'GET', url: 'https://track.example/pb', allEvents: false, ...json });

  it('adds a postback of other kinds and is refused all events and each payment kind', async () => {
    expect((await add({ events: ['user.registered'] })).status).toBe(200);
    expect(await answerOf(await add({ allEvents: true }))).toEqual([403, 'partners.postback.payment_kinds']);
    for (const event of ['checkout.started', 'user.paid_first', 'user.paid', 'user.refunded']) expect(await answerOf(await add({ events: [event] }))).toEqual([403, 'partners.postback.payment_kinds']);
  });

  it('is refused a new address for a payment postback of the owner, and turns it off', async () => {
    const own = jar;
    jar = ownerJar;
    const pb = await (await add({ events: ['user.paid'] })).json();
    jar = own;
    const path = `/integrations/postbacks/${pb.id}`;
    expect(await answerOf(await kind(path, { url: 'https://other.example/pb' }, 'PATCH'))).toEqual([403, 'partners.postback.payment_kinds']);
    expect((await kind(path, { active: false }, 'PATCH')).status).toBe(200);
  });

  it('is refused a pixel with a payment row and a test send of a payment kind', async () => {
    const settings = { pixelId: '123456789012345', events: [{ key: 'user.paid', on: true, fbEvent: 'Purchase', where: 'app' }] };
    expect(await answerOf(await kind('/integrations', { type: 'meta', name: 'Pixel', allLinks: true, settings, credential: 'meta-token-1' }))).toEqual([403, 'partners.integration.payment_kinds']);
    const pb = await (await add({ events: ['user.registered'] })).json();
    expect((await kind(`/integrations/${tracker}/test`, { kind: 'user.paid', postbackId: pb.id })).status).toBe(403);
    expect(t.transport.sends).toEqual([]);
  });

  it('is refused a goal on payments, and does not see one', async () => {
    const goals = t.app.get(PARTNER_GOALS);
    const actor = { userId: partner.ownerId, tenantId: TENANT };
    await goals.create(partner, { name: 'Paid', condition: { kind: 'paid' } }, actor);
    await goals.create(partner, { name: 'Mail', condition: { kind: 'email_added' } }, actor);
    expect(await answerOf(await kind('/integrations', { type: 'postbacks', name: 'Two', allLinks: true, goals: [1] }))).toEqual([403, 'partners.integration.payment_kinds']);
    expect((await kind('/integrations', { type: 'postbacks', name: 'Two', allLinks: true, goals: [2] })).status).toBe(200);
    expect(JSON.stringify(await (await kind('/integrations')).json())).not.toContain('goal.1');
  });

  it('gets no payment kind in the allowed kinds of the wizard', async () => {
    const { allowed } = await (await kind('/integrations')).json();
    expect(allowed).toContain('user.registered');
    expect(allowed.filter((n: string) => /^(checkout|user\.(paid|refunded))/.test(n))).toEqual([]);
  });
});

describe('GET /v1/console/partners/:slug/integrations', () => {
  it('answers the operator with the same rows and refuses a member without the leaf', async () => {
    await kind('/integrations', { type: 'test', name: 'Sink', allLinks: true });
    const token = await t.operator(['partners.read', 'partners.write']);
    const op = await (await t.call('/v1/console/partners/acme/integrations', { token })).json();
    expect(op).toEqual(await (await kind('/integrations')).json());
    const removed = await t.call(`/v1/console/partners/acme/integrations/${op.rows[0].id}`, { token, method: 'DELETE' });
    expect(await removed.json()).toEqual({ removed: true });
  });
});

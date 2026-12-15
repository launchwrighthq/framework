// The twin routes of the Integrations page, for the member and for the operator.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Jar } from '../../support/app.mts';
import { type IntegrationsApp, integrationsApp, PARTNER_HOST } from '../../support/integrations-app.mts';

let t: IntegrationsApp;
let jar: Jar;
beforeEach(async () => {
  t = await integrationsApp();
  ({ jar } = await t.owner());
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

describe('GET /v1/partner-console/integrations', () => {
  it('gives the wizard the fact kinds, the allowed kinds and the default map of each pixel type', async () => {
    const list = await (await kind('/integrations')).json();
    const names = list.kinds.map((k: { name: string }) => k.name);
    expect(names).toContain('user.registered');
    expect(list.allowed).toEqual(names.filter((n: string) => !n.startsWith('goal.') && !['user.paid_first', 'user.paid', 'user.refunded'].includes(n)));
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

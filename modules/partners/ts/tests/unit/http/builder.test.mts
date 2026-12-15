// The twin routes of the landing builder, mounted on their own route table for the member and the operator.
import { randomUUID } from 'node:crypto';
import { twinRoutes } from '@launchwrighthq/console';
import { buildHonoApp } from '@launchwrighthq/http';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN } from '../../../src/index.mts';
import { mountBuilderTwins } from '../../../src/http/builder.mts';
import { landingFiles, type PartnerRow, partners } from '../../../src/schema.mts';
import { LANDING_FILES } from '../../../src/services/landings-provider.mts';
import { PARTNER_KIND } from '../../../src/services/partners.mts';
import { type Jar, PARTNER_HOST, tokenOf } from '../../support/app.mts';
import { type BuilderApp, builderApp, CLIP_CARD, runQueued, SUBJECT, TENANT } from '../../support/builder.mts';

let t: BuilderApp;
let partner: PartnerRow;
let jar: Jar;
let hono: ReturnType<typeof buildHonoApp>;
beforeEach(async () => {
  t = await builderApp();
  partner = await t.builderPartner();
  jar = (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, partner.ownerId)).url))).jar;
  hono = buildHonoApp(t.app, [twinRoutes(t.app, { kind: PARTNER_KIND, module: 'partners' }, mountBuilderTwins)]);
});
afterEach(async () => {
  await t.close();
});

async function send(path: string, init: { json?: unknown; method?: string; host?: string; token?: string } = {}): Promise<Response> {
  const headers = new Headers(init.token === undefined ? jar.headers() : { authorization: `Session ${init.token}` });
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  return hono.request(`https://${init.host ?? PARTNER_HOST}${path}`, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers,
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  });
}

const kind = (path: string, json?: unknown, method?: string) => send(`/v1/partner-console${path}`, { ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

describe('POST /v1/partner-console/landings/builds', () => {
  it('starts a build on the moments step', async () => {
    const res = await kind('/landings/builds', { subject: SUBJECT, template: CLIP_CARD.name });
    expect(await res.json()).toMatchObject({ step: 'moments', state: 'draft', steps: ['target', 'moments', 'cuts', 'words', 'variants', 'publish'], runsUsed: 0, runsCap: 6 });
  });

  it('answers 404 with the builder switch of the partner off', async () => {
    await t.db.update(partners).set({ landingBuilder: false }).where(eq(partners.id, partner.id));
    const res = await kind('/landings/builds', { subject: SUBJECT, template: CLIP_CARD.name });
    expect(res.status).toBe(404);
  });
});

describe('GET /v1/partner-console/landings/builder', () => {
  it('gives the generations of the day and the templates', async () => {
    const body = await (await kind('/landings/builder')).json();
    expect(body).toMatchObject({ on: true, reason: null, generations: { used: 0, total: 5 }, templates: [{ name: CLIP_CARD.name, label: CLIP_CARD.label }] });
  });
});

describe('GET /v1/partner-console/landings/builds/:id/files/:file', () => {
  it('answers the bytes of a file of the build and 404 for a file of no build', async () => {
    const build = (await (await kind('/landings/builds', { subject: SUBJECT, template: CLIP_CARD.name })).json()) as { id: string };
    const still = new Uint8Array([137, 80, 78, 71]);
    t.app.instance(LANDING_FILES, async (key) => (key === 'cuts/m1.png' ? still : null));
    const [row] = await t.db.insert(landingFiles).values({ tenantId: TENANT, buildId: build.id, runId: randomUUID(), moment: 'm1', role: 'still', key: 'cuts/m1.png', contentType: 'image/png' }).returning();
    const listed = await (await kind(`/landings/builds/${build.id}`)).json();
    expect(listed.files).toEqual([{ id: row?.id, moment: 'm1', role: 'still', locale: '', key: 'cuts/m1.png', contentType: 'image/png' }]);
    const res = await kind(`/landings/builds/${build.id}/files/${row?.id}`);
    expect([res.status, res.headers.get('content-type'), [...new Uint8Array(await res.arrayBuffer())]]).toEqual([200, 'image/png', [...still]]);
    expect((await kind(`/landings/builds/${build.id}/files/${randomUUID()}`)).status).toBe(404);
  });
});

describe('POST /v1/console/partners/:slug/landings/builds', () => {
  it('lets an operator with landings.write start a build and refuses one with partners.write alone', async () => {
    const writer = await t.signUp('writer');
    await t.grant(writer.userId, ['partners.read', 'partners.write']);
    const lander = await t.signUp('lander');
    await t.grant(lander.userId, ['partners.read', 'landings.write']);
    const start = (token: string) => send(`/v1/console/partners/${partner.slug}/landings/builds`, { token, host: 'app.example.com', json: { subject: SUBJECT, template: CLIP_CARD.name } });
    expect((await start(writer.token)).status).toBe(403);
    expect((await start(lander.token)).status).toBe(200);
  });
});

describe('GET /v1/console/partners/:slug/landings/builds/:id', () => {
  it('shows the tokens of a run to the operator and hides them from the partner', async () => {
    const build = (await (await kind('/landings/builds', { subject: SUBJECT, template: CLIP_CARD.name })).json()) as { id: string };
    await kind(`/landings/builds/${build.id}/runs`, { kind: 'moments', key: 'moments-http-key' });
    await runQueued(t, build.id);
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.read']);
    const seen = await (await send(`/v1/console/partners/${partner.slug}/landings/builds/${build.id}`, { token: op.token, host: 'app.example.com' })).json();
    const own = await (await kind(`/landings/builds/${build.id}`)).json();
    expect([seen.runs[0].inputTokens, own.runs[0].inputTokens, own.runs[0].costMicros]).toEqual([1000, 0, seen.runs[0].costMicros]);
  });
});

// Partner integrations and the partner API on the booted playground: a goal fact fans out to a
// signed GET postback through the outbound attempt of `webhooks`, a 500 leaves it retrying, a 410
// fails it for good, and Send again delivers it. An API key and an OAuth token on the
// MCP server of the partner host both read the links of the partner.
import { randomBytes } from 'node:crypto';
import { s256 } from '@launchwrighthq/api';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { deliveries, deliveryAttempts, goalKind, PARTNER_DELIVERIES, PARTNER_GOALS, PARTNER_SIGN_IN, PARTNER_TRACKING_LINKS, PARTNERS } from '@launchwrighthq/partners';
import { lwSignatureHeader, signedContent } from '@launchwrighthq/webhooks';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { postbackSink, seedIntegrations } from '../support/integrations-seed.mts';
import { arrive, join, seedTerms, settle } from '../support/partners-seed.mts';
import { type Booted, bootPlayground, request, signedIn, SYSTEM } from '../support/playground.mts';

const PARTNER_HOST = (projectConfig.modules as unknown as { partners: { host: string } }).partners.host;
const CSRF = 'i'.repeat(32);
const REDIRECT = 'http://127.0.0.1:7777/callback';
const CLICK = 'ad-7';

const sink = postbackSink();
let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground({ extra: [sink.provider] });
});
afterAll(async () => booted?.app.shutdown());

/** A request to the partner host, with the partner cookie when given. */
async function partnerCall(path: string, opts: { cookie?: string; method?: string; json?: unknown; bearer?: string } = {}): Promise<Response> {
  const headers = new Headers({ cookie: [`__Host-lw_csrf=${CSRF}`, ...(opts.cookie ? [opts.cookie] : [])].join('; '), 'x-csrf-token': CSRF });
  if (opts.json !== undefined) headers.set('content-type', 'application/json');
  if (opts.bearer !== undefined) headers.set('authorization', `Bearer ${opts.bearer}`);
  const init: RequestInit = { method: opts.method ?? (opts.json !== undefined ? 'POST' : 'GET'), headers, ...(opts.json !== undefined ? { body: JSON.stringify(opts.json) } : {}) };
  return booted.hono.request(new Request(`https://${PARTNER_HOST}${path}`, init));
}

/** A partner with terms, goal 1, the integrations seed and one link. */
async function seededPartner(slug: string) {
  const app = booted.app;
  const owner = await signedIn(app, []);
  const partner = await app.get(PARTNERS).create({ tenantId: DEFAULT_TENANT_ID, ownerId: owner.userId, slug, name: `Partner ${slug}` }, SYSTEM);
  const actor = { userId: owner.userId, tenantId: DEFAULT_TENANT_ID, via: 'session' as const };
  await seedTerms(app, partner);
  await app.get(PARTNER_GOALS).create(partner, { name: 'First payment', condition: { kind: 'paid' } }, actor);
  const seeded = await seedIntegrations(app, partner, actor);
  const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: 'Video' }, actor);
  return { partner, owner, actor, seeded, link };
}

/** Spends a sign-in link of the owner on the partner host and gives the partner cookie. */
async function partnerSession(userId: string): Promise<string> {
  const { url } = await booted.app.get(PARTNER_SIGN_IN).forUser(DEFAULT_TENANT_ID, userId);
  const token = new URL(url ?? '').hash.replace('#t=', '');
  const res = await partnerCall('/auth/console/partner/enter', { json: { token } });
  expect(res.status, await res.clone().text()).toBe(200);
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_partner='));
  if (cookie === undefined) throw new Error('the enter route set no partner cookie');
  return cookie.split(';')[0] as string;
}

const attemptsOf = async (deliveryId: string) =>
  booted.app.get(DB).select().from(deliveryAttempts).where(eq(deliveryAttempts.deliveryId, deliveryId)).orderBy(asc(deliveryAttempts.n));

describe('partner postbacks of the playground', () => {
  it('signs a goal postback, retries a 500 and delivers a failed one on resend', async () => {
    const app = booted.app;
    const { partner, actor, seeded, link } = await seededPartner('integrations-p1');
    const userId = await join(app, await arrive(app, `https://playground.test/?ref=${link.token}&c=${CLICK}`), 'Reader');
    await settle(app, userId);

    const [delivery] = await app
      .get(DB)
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.partnerId, partner.id), eq(deliveries.postbackId, seeded.postbackId), eq(deliveries.event, goalKind(1))));
    if (delivery === undefined) throw new Error('the goal fact made no postback delivery');

    sink.fail(1);
    const sent = sink.calls.length;
    await app.get(PARTNER_DELIVERIES).attempt(delivery.id);
    const first = sink.calls[sent];
    expect(new URL(first?.url ?? '').searchParams.get('click')).toBe(CLICK);
    // The receiver checks the GET by its query: HMAC-SHA256 of "<t>.<delivery id>.<query>".
    const header = first?.headers.get('lw-signature') ?? '';
    const t = Number(/t=(\d+)/.exec(header)?.[1]);
    expect(header).toBe(lwSignatureHeader(seeded.secret, t, delivery.id, signedContent({ method: 'GET', url: first?.url ?? '', body: '' })));
    expect((await attemptsOf(delivery.id)).map((a) => [a.outcome, a.status])).toEqual([['retry', 500]]);

    // The retry waits out its backoff; the job of the next attempt runs at `next_attempt_at`.
    await app.get(DB).update(deliveries).set({ nextAttemptAt: new Date(0) }).where(eq(deliveries.id, delivery.id));
    sink.fail(1, 410);
    await app.get(PARTNER_DELIVERIES).attempt(delivery.id);
    await app.get(PARTNER_DELIVERIES).resend(partner, delivery.id, actor);
    await app.get(PARTNER_DELIVERIES).attempt(delivery.id);

    expect((await attemptsOf(delivery.id)).map((a) => [a.outcome, a.status])).toEqual([
      ['retry', 500],
      ['permanent', 410],
      ['delivered', 200],
    ]);
    expect(sink.calls.length - sent).toBe(3);
  });
});

describe('the partner API of the playground', () => {
  it('reads the partner links with an API key and with an OAuth token over MCP', async () => {
    const { owner, seeded } = await seededPartner('integrations-p2');
    const listed = await request(booted.hono, '/v1/partner/links', { headers: { authorization: `Bearer ${seeded.apiKey}` } });
    expect(listed.status, await listed.clone().text()).toBe(200);
    expect(JSON.stringify(await listed.json())).toContain('"name":"Video"');

    const cookie = await partnerSession(owner.userId);
    const client = await (await partnerCall('/v1/partner-console/oauth/register', { json: { client_name: 'Agent', redirect_uris: [REDIRECT] } })).json();
    const verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', code_challenge: s256(verifier), code_challenge_method: 'S256', state: 's-1' });
    const consent = await (await partnerCall(`/v1/partner-console/oauth/consent?${query}`, { cookie })).json();
    const decided = await (await partnerCall(`/v1/partner-console/oauth/consent/${consent.request}`, { cookie, json: { decision: 'allow', access: 'read' } })).json();
    const code = new URL(decided.redirect).searchParams.get('code');
    const tokens = await (
      await partnerCall('/v1/partner-console/oauth/token', { json: { grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: REDIRECT, code_verifier: verifier } })
    ).json();

    const called = await partnerCall('/mcp', { bearer: tokens.access_token, json: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'links_list', arguments: {} } } });
    expect(called.status, await called.clone().text()).toBe(200);
    expect(JSON.stringify((await called.json()).result.structuredContent)).toContain('"name":"Video"');
  });
});

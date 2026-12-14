// The integrations seed of the playground tests. `postbackSink` binds the outbound IO of `webhooks`
// to a recording fetch and a public DNS answer, so a postback reaches no network. `seedIntegrations`
// gives a partner a postbacks integration with one GET postback, a Meta integration on the fake
// pixel driver, a tag on both, and an API key; `tagLink` puts the tag on a link. `sendDue` runs the due
// deliveries of a partner once, as the job `partners.deliver` does.
import { DB } from '@launchwrighthq/db';
import { type Actor, type App, CLOCK, type Provider } from '@launchwrighthq/kernel';
import { deliveries, type LinkRow, PARTNER_DELIVERIES, PARTNER_INTEGRATIONS, PARTNER_POSTBACKS, PARTNER_TAGS, type PartnerRow } from '@launchwrighthq/partners';
import { PARTNER_API_ACCESS, PARTNER_API_KEYS } from '@launchwrighthq/partners/api';
import { defaultWebhookIo, WEBHOOKS_IO } from '@launchwrighthq/webhooks';
import { type RecordedRequest, recordingFetch } from '@launchwrighthq/webhooks/testing';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { bindings, SYSTEM } from './playground.mts';

/** The address of the seeded postback. `{CLICKID}` takes the click id of the user. */
export const POSTBACK_URL = 'https://track.example.com/pb?click={CLICKID}';
/** The pixel id of the seeded Meta integration. */
export const META_PIXEL_ID = '123456789012345';
/** The names of the seeded integrations, tag and key. */
export const SEEDED = { postbacks: 'Mila tracker', meta: 'Meta pixel', tag: 'tracker', key: 'Reporting' } as const;

export interface PostbackSink {
  /** The provider that binds `WEBHOOKS_IO` after `webhooks`. */
  provider: Provider;
  /** Each postback request, in order. */
  calls: RecordedRequest[];
  /** The next `n` requests answer `status`, 500 by default. */
  fail(n: number, status?: number): void;
}

/** A recording postback receiver: 200 for each request, or the status of `fail` while it holds a count. */
export function postbackSink(): PostbackSink {
  let failing = 0;
  let failStatus = 500;
  const fetch = recordingFetch(() => {
    if (failing === 0) return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
    failing -= 1;
    return new Response('receiver refused', { status: failStatus, headers: { 'content-type': 'text/plain' } });
  });
  const provider = bindings('test-postback-sink', ['webhooks'], (app) => {
    app.instance(WEBHOOKS_IO, { ...defaultWebhookIo, fetch, lookup: async () => [{ address: '93.184.216.34', family: 4 }], now: () => app.get(CLOCK).now() });
  });
  return {
    provider,
    calls: fetch.calls,
    fail(n, status = 500) {
      failing = n;
      failStatus = status;
    },
  };
}

export interface SeededIntegrations {
  postbacksId: string;
  postbackId: string;
  metaId: string;
  /** The signing secret of the postbacks integration, shown once. */
  secret: string;
  /** The seeded API key, shown once. */
  apiKey: string;
}

/** The integrations, the tag and the API key of `partner`. Call it before the traffic, so each fact fans out. */
export async function seedIntegrations(app: App, partner: PartnerRow, owner: Actor): Promise<SeededIntegrations> {
  const made = await app.get(PARTNER_INTEGRATIONS).create(partner, { type: 'postbacks', name: SEEDED.postbacks, allLinks: true, goals: [1], tags: [SEEDED.tag] }, owner);
  if (made.secret === null) throw new Error('a postbacks integration gave no signing secret');
  const postback = await app.get(PARTNER_POSTBACKS).create(partner, made.integration.id, { method: 'GET', url: POSTBACK_URL, allEvents: true }, owner);
  const meta = await app
    .get(PARTNER_INTEGRATIONS)
    .create(partner, { type: 'meta', name: SEEDED.meta, allLinks: true, goals: [1], tags: [SEEDED.tag], settings: { pixelId: META_PIXEL_ID }, credential: 'fake-meta-token' }, owner);
  const enabled = await app.get(PARTNER_API_ACCESS).set(partner, { enabled: true }, SYSTEM);
  const { key } = await app.get(PARTNER_API_KEYS).create(enabled, { name: SEEDED.key, access: 'read' }, { actor: owner, personId: owner.userId, any: true });
  return { postbacksId: made.integration.id, postbackId: postback.id, metaId: meta.integration.id, secret: made.secret, apiKey: key };
}

/** Puts the seeded tag on one link of the partner. */
export async function tagLink(app: App, partner: PartnerRow, link: LinkRow, owner: Actor): Promise<void> {
  await app.get(PARTNER_TAGS).setRow(partner, 'links', link.id, [SEEDED.tag], owner);
}

/** Runs one attempt of each due, open delivery of the partner, oldest first. Gives the ids it ran. */
export async function sendDue(app: App, partnerId: string): Promise<string[]> {
  const due = await app
    .get(DB)
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(and(eq(deliveries.partnerId, partnerId), isNull(deliveries.deliveredAt), isNull(deliveries.deadAt)))
    .orderBy(asc(deliveries.createdAt));
  for (const d of due) await app.get(PARTNER_DELIVERIES).attempt(d.id);
  return due.map((d) => d.id);
}

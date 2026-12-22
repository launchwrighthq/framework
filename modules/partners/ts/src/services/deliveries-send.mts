// What one attempt of a delivery reads and sends: the fact, the integration, the postback, the
// partner and the link, then one signed postback or one pixel event. Nothing here writes; the
// outcome goes to `deliveries-write.mts`. A delivery that the partner, the integration or the
// postback holds off waits. A kind that the terms, the postback or the goals no longer send closes.
import type { Db } from '@launchwrighthq/db';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { PixelIdentity, PixelOutcome } from '../drivers/pixel/contract.mts';
import {
  deliveryPauses,
  type DeliveryRow,
  type FactRow,
  facts,
  type IntegrationRow,
  integrations,
  links,
  type PartnerRow,
  partners,
  type PostbackRow,
  postbacks,
} from '../schema.mts';
import { attributionOf, clickIdOf } from './facts.mts';
import { contentOf, goalNumberOf } from './facts-kinds.mts';
import { goalsOfIntegrations, postbackSends } from './integrations-read.mts';
import { kindAllowed } from './integrations-rules.mts';
import type { PostbackTransport, SendOutcome } from './integrations-tokens.mts';
import { factIdentity, firstPaymentRows, type IdentitySource, isPixelType, type PixelType, type PixelTypeDef, pixelEvent, sendPixel, serverRow, storedRows } from './pixels.mts';
import { buildRequest, type FieldValues, namedUserFields, namesTheUser, type PostbackRequest } from './postbacks-request.mts';

/** Everything one attempt reads. */
export interface AttemptContext {
  delivery: DeliveryRow;
  fact: FactRow | null;
  integration: IntegrationRow;
  postback: PostbackRow | null;
  partner: PartnerRow;
  link: { code: number; name: string } | null;
  /** True for a payment fact of the first payment of the user. */
  firstPayment: boolean;
  /** The end of a pause of the queue of the partner, or null. */
  pausedUntil: Date | null;
  /** The live goals that the integration reports. */
  goals: number[];
}

/** What an attempt gave: a send outcome, a close before any send, or a wait with no write. */
export type Attempted =
  | { kind: 'sent'; outcome: SendOutcome | PixelOutcome; request: Record<string, unknown> | null; deliveredTo?: string[] }
  | { kind: 'closed'; reason: string; error: string }
  | { kind: 'waiting' }
  | { kind: 'paused'; until: Date };

/** True when a `user.paid` fact is the first payment of its user: its `user.paid_first` fact names the same payment. */
export async function isFirstPayment(db: Db, fact: FactRow): Promise<boolean> {
  if (fact.kind !== 'user.paid' || fact.userId === null) return false;
  const [first] = await db
    .select({ id: facts.id })
    .from(facts)
    .where(and(eq(facts.tenantId, fact.tenantId), eq(facts.partnerId, fact.partnerId), eq(facts.userId, fact.userId), eq(facts.kind, 'user.paid_first'), sql`${facts.payload}->>'paymentId' = ${fact.subject}`))
    .limit(1);
  return first !== undefined;
}

export async function loadContext(db: Db, delivery: DeliveryRow, now: Date): Promise<AttemptContext | null> {
  const [[integration], [partner], [fact], [pause]] = await Promise.all([
    db.select().from(integrations).where(eq(integrations.id, delivery.integrationId)),
    db.select().from(partners).where(eq(partners.id, delivery.partnerId)),
    db.select().from(facts).where(eq(facts.id, delivery.factId)),
    db.select({ until: deliveryPauses.until }).from(deliveryPauses).where(and(eq(deliveryPauses.partnerId, delivery.partnerId), gt(deliveryPauses.until, now))),
  ]);
  if (integration === undefined || partner === undefined) return null;
  const [postback] = delivery.postbackId === null ? [] : await db.select().from(postbacks).where(eq(postbacks.id, delivery.postbackId));
  const linkId = fact?.linkId ?? null;
  const [link] = linkId === null ? [] : await db.select({ code: links.code, name: links.name }).from(links).where(eq(links.id, linkId));
  const goals = (await goalsOfIntegrations(db, [integration.id])).get(integration.id) ?? [];
  const firstPayment = fact !== undefined && (fact.kind === 'user.paid_first' || (await isFirstPayment(db, fact)));
  return { delivery, fact: fact ?? null, integration, postback: postback ?? null, partner, link: link ?? null, firstPayment, pausedUntil: pause?.until ?? null, goals };
}

/** The reason that closes a delivery before a send, or null when it may go. */
export function closeReason(c: AttemptContext, every: readonly string[]): string | null {
  const kind = c.delivery.event;
  if (c.fact === null) return 'fact gone';
  if (c.partner.status === 'removed') return 'partner removed';
  if (c.integration.removedAt !== null) return 'integration removed';
  if (c.delivery.postbackId !== null && (c.postback === null || c.postback.removedAt !== null)) return 'postback removed';
  if (!kindAllowed(c.partner, kind)) return 'kind withdrawn';
  const goal = goalNumberOf(kind);
  if (goal !== null && !c.goals.includes(goal)) return 'kind withdrawn';
  if (c.postback !== null && !postbackSends(c.postback, [...every, ...c.goals.map((n) => `goal.${n}`)]).includes(kind)) return 'kind withdrawn';
  return null;
}

/** True when the partner, the integration and the postback are on: an off one holds the delivery. */
export const sendable = (c: AttemptContext): boolean => c.partner.status === 'active' && c.integration.active && (c.postback === null || c.postback.active);

/** The arrival of the user with this partner: the click id and the link parameters. */
async function arrival(db: Db, c: AttemptContext): Promise<{ clickId: string | null; params: Record<string, string> }> {
  const fact = c.fact as FactRow;
  const own = typeof fact.payload.params === 'object' && fact.payload.params !== null ? (fact.payload.params as Record<string, string>) : null;
  const found = fact.userId === null ? null : await attributionOf(db, c.partner.tenantId, fact.userId);
  const claim = found !== null && found.partnerId === c.partner.id ? found : null;
  return { clickId: clickIdOf(fact) ?? claim?.clickId ?? null, params: own ?? claim?.params ?? {} };
}

/** The field values of a fact for a postback. A field that the fact does not carry is absent. */
export function fieldValues(c: AttemptContext, clickId: string | null, params: Readonly<Record<string, string>>, sentAt: Date): FieldValues {
  const fact = c.fact as FactRow;
  const p = fact.payload;
  const goal = goalNumberOf(fact.kind);
  const content = contentOf(fact);
  const values: FieldValues = {
    event: c.delivery.event,
    partner: c.partner.slug,
    sent_at: sentAt.toISOString(),
    link: c.link?.code ?? 'default',
    ...(c.link !== null ? { link_name: c.link.name } : {}),
    ...(fact.userId !== null ? { user_id: fact.userId } : {}),
    ...(clickId !== null ? { click_id: clickId } : {}),
    ...(goal !== null ? { goal } : {}),
    ...(typeof p.amountMinor === 'number' ? { amount: p.amountMinor } : {}),
    ...(typeof p.currency === 'string' ? { currency: p.currency } : {}),
    ...(typeof p.paymentId === 'string' ? { payment_id: p.paymentId } : {}),
    ...(fact.kind === 'user.paid' || fact.kind === 'user.paid_first' ? { first: c.firstPayment } : {}),
    ...(content !== null ? { content } : {}),
  };
  for (const name of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'sub1', 'sub2'] as const) {
    if (typeof params[name] === 'string') values[name] = params[name];
  }
  return values;
}

/** The record of a postback request for the attempt log: the address and the body. */
export const requestRecord = (r: PostbackRequest): Record<string, unknown> => ({ method: r.method, url: r.url, body: r.body });

export interface SendDeps {
  transport: () => PostbackTransport;
  pixels: () => Record<PixelType, PixelTypeDef>;
  /** What the app stores about the user: the browser ids, the email and the device. */
  known?: IdentitySource;
  /** What the product adds. It wins over the rest. */
  identity?: IdentitySource;
  /** The page address of a link: the page of a Meta or TikTok event. Null when the app has no web address. */
  pageAddress?: (linkId: string, tenantId: string) => Promise<string | null>;
  credentialOf(row: IntegrationRow): string | null;
}

/** One postback request. A GET that cannot say whose event it is closes with `no click id`. */
async function sendPostback(db: Db, c: AttemptContext, deps: SendDeps, now: Date): Promise<Attempted> {
  const postback = c.postback as PostbackRow;
  const { clickId, params } = await arrival(db, c);
  const values = fieldValues(c, clickId, params, now);
  if (postback.method === 'GET' && !namesTheUser(postback, values)) {
    return { kind: 'closed', reason: namedUserFields(postback).includes('click_id') ? 'no click id' : 'no user id', error: 'the request names no user' };
  }
  const request = buildRequest({ method: postback.method === 'GET' ? 'GET' : 'POST', url: postback.url, params: postback.params }, c.delivery.event, values, params);
  const secret = deps.credentialOf(c.integration);
  if (secret === null) return { kind: 'closed', reason: 'no signing secret', error: 'the integration has no signing secret' };
  const outcome = await deps.transport().send({ ...request, secret, event: c.delivery.event, deliveryId: c.delivery.id });
  return { kind: 'sent', outcome, request: requestRecord(request) };
}

/** One pixel event through the drivers of the type. A row that is off closes with `kind withdrawn`. */
async function sendPixelEvent(db: Db, c: AttemptContext, deps: SendDeps, every: readonly string[]): Promise<Attempted> {
  const type = c.integration.type as PixelType;
  const def = deps.pixels()[type];
  const sentFirst = c.firstPayment && every.includes('user.paid_first');
  const row = serverRow(type, sentFirst ? firstPaymentRows(type, c.integration.settings) : storedRows(c.integration.settings), c.delivery.event);
  if (row === null) return { kind: 'closed', reason: 'kind withdrawn', error: `the integration no longer sends ${c.delivery.event}` };
  const fact = c.fact as FactRow;
  const { params } = await arrival(db, c);
  const nothing: Partial<PixelIdentity> = {};
  const [known, extra] = await Promise.all([deps.known?.(fact) ?? nothing, deps.identity?.(fact) ?? nothing]);
  const base = factIdentity(fact, params);
  // A click id of the arrival brought the user to this partner, so it wins over a stored one.
  const identity = { ...known, ...base, ...extra, clickIds: { ...known.clickIds, ...base.clickIds, ...extra.clickIds } };
  const settings = Object.fromEntries(Object.entries(c.integration.settings).filter(([k]) => k !== 'events'));
  const page = fact.linkId === null ? null : ((await deps.pageAddress?.(fact.linkId, fact.tenantId)) ?? null);
  const event = pixelEvent(fact, c.delivery.event, identity, page === null ? {} : { sourceUrl: page });
  const { deliveredTo, ...outcome } = await sendPixel(def, { settings, credential: deps.credentialOf(c.integration), event }, row, c.delivery.deliveredTo);
  if (outcome.kind === 'permanent' && outcome.closedReason !== undefined && outcome.request === undefined) return { kind: 'closed', reason: outcome.closedReason, error: outcome.error };
  return { kind: 'sent', outcome, request: outcome.request ?? null, deliveredTo };
}

/** One attempt of a delivery that the caller holds by its lease. */
export async function attemptOnce(db: Db, c: AttemptContext, deps: SendDeps, every: readonly string[], now: Date): Promise<Attempted> {
  const reason = closeReason(c, every);
  if (reason !== null) return { kind: 'closed', reason, error: reason };
  if (c.pausedUntil !== null) return { kind: 'paused', until: c.pausedUntil };
  if (!sendable(c)) return { kind: 'waiting' };
  if (c.integration.type === 'test') {
    const request = { event: c.delivery.event, factId: c.delivery.factId };
    return { kind: 'sent', outcome: { kind: 'delivered', status: 200, durationMs: 0 }, request };
  }
  if (isPixelType(c.integration.type)) return sendPixelEvent(db, c, deps, every);
  return sendPostback(db, c, deps, now);
}

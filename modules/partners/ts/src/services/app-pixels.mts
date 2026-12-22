// The browser side of the pixel integrations. A map row set to `app` or `both` is fired by the
// pixel of the app, with the fact id as the event id, so a vendor that also gets the server event
// counts it once. The app asks for the events of its user: each pixel of the partner of the user,
// its page call, and the facts of the last 48 hours that its map fires in the browser. The insert of
// `partners.app_pixels` gives each event once, also when two replicas answer at the same time.
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { appPixels, type FactRow, facts, integrationLinks, type IntegrationRow, integrations, type PartnerRow, partners } from '../schema.mts';
import { type MapRow, PAGEVIEW, whereOf } from './event-map.mts';
import { attributionOf } from './facts.mts';
import { kindAllowed } from './integrations-rules.mts';
import { firstPaymentRows, isPixelType, type PixelType, pixelEvent, storedRows } from './pixels.mts';

/** The facts that the app still fires: the ones of this window before the call. */
export const APP_PIXEL_WINDOW_MS = 48 * 3_600_000;
/** The most facts of one user that one call reads. */
export const APP_PIXEL_FACTS_MAX = 200;

/** One event that the browser fires on one pixel. */
export interface AppPixelEvent {
  /** The fact id: the event id that the vendor matches with the server event. */
  eventId: string;
  /** The Meta or TikTok event. Absent for Google. */
  name?: string;
  /** Google: the Ads conversion `AW-<id>/<label>`, when the row names a label and the integration a tag. */
  sendTo?: string;
  /** Google: the GA4 event, when the integration names a measurement id. */
  gaEvent?: string;
  value?: number;
  currency?: string;
  contentIds?: string[];
}

/** One pixel of the partner of the user, with its ids, its page call and its events. */
export interface AppPixel {
  integrationId: string;
  type: PixelType;
  /** Meta: `pixelId`. TikTok: `pixelCode`. Google: `tagId` and `measurementId`, either one null. */
  ids: Record<string, string | null>;
  /** The page call of the `pageview` row, or null when the row is off. Google gives `page_view`. */
  pageview: string | null;
  events: AppPixelEvent[];
}

export interface AppPixelDeps {
  clock?: Clock;
  /** The goal kinds that the terms of the partner withhold. */
  withheldGoals: (db: Db, partner: PartnerRow) => Promise<ReadonlySet<string>>;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The vendor ids that the browser pixel of a type loads. */
function idsOf(type: PixelType, settings: Record<string, unknown>): Record<string, string | null> {
  if (type === 'meta') return { pixelId: text(settings.pixelId) };
  if (type === 'tiktok') return { pixelCode: text(settings.pixelCode) };
  return { tagId: text(settings.tagId), measurementId: text(settings.measurementId) };
}

/** The row of a key when it is on and the browser fires it. */
function browserRow(rows: readonly MapRow[], key: string): MapRow | null {
  const row = rows.find((r) => r.key === key);
  return row?.on === true && whereOf(row) !== 'server' ? row : null;
}

/** The vendor fields of one row for one pixel, or null when the row names nothing that the pixel can fire. */
function vendorFields(type: PixelType, ids: Record<string, string | null>, row: MapRow): Pick<AppPixelEvent, 'name' | 'sendTo' | 'gaEvent'> | null {
  const r = row as MapRow & Record<string, unknown>;
  if (type !== 'google') {
    const name = text(type === 'meta' ? r.fbEvent : r.ttEvent);
    return name === null ? null : { name };
  }
  const label = text(r.label);
  const sendTo = label !== null && ids.tagId !== null ? `${ids.tagId}/${label}` : null;
  const gaEvent = ids.measurementId !== null ? text(r.gaEvent) : null;
  if (sendTo === null && gaEvent === null) return null;
  return { ...(sendTo !== null ? { sendTo } : {}), ...(gaEvent !== null ? { gaEvent } : {}) };
}

function eventOf(type: PixelType, ids: Record<string, string | null>, row: MapRow, fact: FactRow): AppPixelEvent | null {
  const fields = vendorFields(type, ids, row);
  if (fields === null) return null;
  const server = pixelEvent(fact, fact.kind, { externalId: '', clickIds: {} });
  return {
    eventId: fact.id,
    ...fields,
    ...(server.value !== undefined ? { value: server.value.amount, currency: server.value.currency } : {}),
    ...(server.contentIds !== undefined ? { contentIds: [...server.contentIds] } : {}),
  };
}

function pageviewOf(type: PixelType, rows: readonly MapRow[]): string | null {
  const row = browserRow(rows, PAGEVIEW);
  if (row === null) return null;
  const r = row as MapRow & Record<string, unknown>;
  return type === 'meta' ? text(r.fbEvent) : type === 'tiktok' ? text(r.ttEvent) : text(r.gaEvent);
}

export class AppPixelService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: AppPixelDeps,
  ) {}

  /** The pixels of the partner that brought the user, each with the events that no earlier call gave. Empty for any other user. */
  async pending(tenantId: string, userId: string): Promise<AppPixel[]> {
    const found = await attributionOf(this.db, tenantId, userId);
    if (found === null) return [];
    const [partner] = await this.db.select().from(partners).where(eq(partners.id, found.partnerId));
    if (partner === undefined || partner.status !== 'active') return [];
    const pixels = await this.pixelsOf(found.partnerId, found.linkId);
    if (pixels.length === 0) return [];
    const since = new Date((this.deps.clock ?? systemClock).now() - APP_PIXEL_WINDOW_MS);
    const recent = await this.db
      .select()
      .from(facts)
      .where(and(eq(facts.partnerId, found.partnerId), eq(facts.userId, userId), gte(facts.createdAt, since)))
      .orderBy(asc(facts.createdAt), asc(facts.id))
      .limit(APP_PIXEL_FACTS_MAX);
    const withheld = await this.deps.withheldGoals(this.db, partner);
    const allowed = recent.filter((f) => kindAllowed(partner, f.kind) && !withheld.has(f.kind));
    const firstPayments = new Set(allowed.filter((f) => f.kind === 'user.paid_first').map((f) => String(f.payload.paymentId ?? '')));
    const drafts = pixels.map((p) => {
      const type = p.type as PixelType;
      const ids = idsOf(type, p.settings);
      const rows = storedRows(p.settings);
      const rowsOfFirst = firstPaymentRows(type, p.settings);
      const events = allowed.flatMap((f) => {
        const row = browserRow(f.kind === 'user.paid' && firstPayments.has(f.subject) ? rowsOfFirst : rows, f.kind);
        const event = row === null ? null : eventOf(type, ids, row, f);
        return event === null ? [] : [event];
      });
      return { integrationId: p.id, type, ids, pageview: pageviewOf(type, rows), events };
    });
    const sent = await this.markSent(tenantId, found.partnerId, userId, drafts);
    return drafts.map((d) => ({ ...d, events: d.events.filter((e) => sent.has(`${d.integrationId}:${e.eventId}`)) }));
  }

  /** The active pixel integrations of a partner that cover the link. */
  private async pixelsOf(partnerId: string, linkId: string): Promise<IntegrationRow[]> {
    const live = (await this.db
      .select()
      .from(integrations)
      .where(and(eq(integrations.partnerId, partnerId), eq(integrations.active, true), isNull(integrations.removedAt)))
      .orderBy(asc(integrations.createdAt))).filter((i) => isPixelType(i.type));
    const scoped = live.filter((i) => !i.allLinks).map((i) => i.id);
    const covered =
      scoped.length === 0
        ? []
        : await this.db
            .select({ id: integrationLinks.integrationId })
            .from(integrationLinks)
            .where(and(inArray(integrationLinks.integrationId, scoped), eq(integrationLinks.linkId, linkId)));
    return live.filter((i) => i.allLinks || covered.some((c) => c.id === i.id));
  }

  /** Records the events as sent and gives the keys `<integration>:<fact>` that this call recorded. */
  private async markSent(tenantId: string, partnerId: string, userId: string, drafts: ReadonlyArray<{ integrationId: string; events: AppPixelEvent[] }>): Promise<Set<string>> {
    const values = drafts.flatMap((d) => d.events.map((e) => ({ tenantId, partnerId, integrationId: d.integrationId, factId: e.eventId, userId })));
    if (values.length === 0) return new Set();
    const made = await this.db.insert(appPixels).values(values).onConflictDoNothing().returning({ integrationId: appPixels.integrationId, factId: appPixels.factId });
    return new Set(made.map((m) => `${m.integrationId}:${m.factId}`));
  }
}

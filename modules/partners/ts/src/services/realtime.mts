// The realtime figures of one partner: its users online now, per minute over the last 30 minutes,
// by country, by source, and the content they are on. Presence comes from the cache rosters of
// `analytics`; only the users of the partner count. One answer per partner and link lives in the
// shared cache for `REALTIME_TTL_MS`, so N replicas and M open pages read presence once per period.
import type { Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import type { PartnerRow } from '../schema.mts';
import { utcDay } from './campaign-spend.mts';
import { type ContentNowProvider, type ContentNowRow, contentNowOf, type OnlineUser } from './content-now.mts';
import { campaignsOfUsers, firstCountriesOf, type PartnerOnlineUser, partnerUsersOf } from './realtime-users.mts';

/** The presence that the figures read: `presence` of the `analytics` service fits it. */
export interface RealtimePresence {
  online(tenantId: string): Promise<Array<{ actorId: string; meta: Record<string, unknown> }>>;
  slots(tenantId: string, since: Date): Promise<Array<{ start: Date; actorIds: string[] }>>;
}

/** The shared cache that keeps one answer: the `CACHE` manager fits it. */
export interface RealtimeCache {
  wrap<T>(key: string, ttlMs: number, fn: () => T | Promise<T>): Promise<T>;
}

export const REALTIME_TTL_MS = 15_000;
export const REALTIME_MINUTES = 30;
const MINUTE_MS = 60_000;
const CONTENT_ROWS = 10;
const SOURCE_ROWS = 50;

export const SOURCE_DIMENSIONS = ['kind', 'channel', 'link', 'campaign'] as const;
export type SourceDimension = (typeof SOURCE_DIMENSIONS)[number];

export interface SourceRow {
  key: string;
  label: string;
  users: number;
}

export interface RealtimeView {
  /** False when the app binds no presence: every figure is empty. */
  available: boolean;
  /** When the figures were read, ISO. */
  at: string;
  now: number;
  last30: number;
  /** The users of each minute, oldest first; the last one is the minute in progress. */
  minutes: Array<{ at: string; users: number }>;
  /** Online now by country code, most first; null is a user without a country. */
  countries: Array<{ country: string | null; users: number }>;
  sources: Record<SourceDimension, SourceRow[]>;
  content: ContentNowRow[];
}

export interface RealtimeDeps {
  presence: () => RealtimePresence | null;
  cache: RealtimeCache;
  contentNow: NamedRegistry<ContentNowProvider>;
  clock: { date(): Date };
}

const KIND_LABELS: Readonly<Record<string, string>> = { direct: 'Direct', landing: 'Landing', bot: 'Bot' };

/** The counts of one key per user, most first. */
function tally(users: readonly PartnerOnlineUser[], keyOf: (u: PartnerOnlineUser) => { key: string; label: string }): SourceRow[] {
  const rows = new Map<string, SourceRow>();
  for (const u of users) {
    const { key, label } = keyOf(u);
    const row = rows.get(key) ?? { key, label, users: 0 };
    row.users += 1;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.users - a.users || a.label.localeCompare(b.label)).slice(0, SOURCE_ROWS);
}

const countryOfMeta = (meta: Record<string, unknown>): string | null => {
  const c = meta['country'];
  return typeof c === 'string' && /^[A-Za-z]{2}$/.test(c) ? c.toUpperCase() : null;
};

/** Every minute start of the window, oldest first. */
function minuteStarts(now: Date): number[] {
  const current = now.getTime() - (now.getTime() % MINUTE_MS);
  return Array.from({ length: REALTIME_MINUTES }, (_, i) => current - (REALTIME_MINUTES - 1 - i) * MINUTE_MS);
}

// The figures of an app that binds no presence: every count is 0.
function offRealtime(at: Date): RealtimeView {
  return {
    available: false,
    at: at.toISOString(),
    now: 0,
    last30: 0,
    minutes: minuteStarts(at).map((m) => ({ at: new Date(m).toISOString(), users: 0 })),
    countries: [],
    sources: { kind: [], channel: [], link: [], campaign: [] },
    content: [],
  };
}

export class RealtimeService {
  constructor(
    private readonly db: Db,
    private readonly deps: RealtimeDeps,
  ) {}

  /** The figures of the partner, narrowed to the links of `linkIds` when it is set. */
  figures(partner: PartnerRow, linkIds: readonly string[] | null): Promise<RealtimeView> {
    const key = linkIds === null ? 'all' : [...linkIds].sort().join(',');
    return this.deps.cache.wrap(`partners:realtime:${partner.id}:${key}`, REALTIME_TTL_MS, () => this.read(partner, linkIds));
  }

  private async read(partner: PartnerRow, linkIds: readonly string[] | null): Promise<RealtimeView> {
    const at = this.deps.clock.date();
    const presence = this.deps.presence();
    if (presence === null) return offRealtime(at);
    const starts = minuteStarts(at);
    const [online, slots] = await Promise.all([presence.online(partner.tenantId), presence.slots(partner.tenantId, new Date(starts[0] as number))]);
    const seen = new Set<string>([...online.map((e) => e.actorId), ...slots.flatMap((s) => s.actorIds)]);
    const ours = await partnerUsersOf(this.db, partner.id, [...seen], linkIds);
    const byId = new Map(ours.map((u) => [u.userId, u]));
    const perMinute = new Map<number, Set<string>>(starts.map((m) => [m, new Set<string>()]));
    for (const slot of slots) {
      const minute = slot.start.getTime() - (slot.start.getTime() % MINUTE_MS);
      const bucket = perMinute.get(minute);
      if (bucket !== undefined) for (const id of slot.actorIds) if (byId.has(id)) bucket.add(id);
    }
    const nowUsers = online.filter((e) => byId.has(e.actorId));
    const last30 = new Set([...perMinute.values()].flatMap((s) => [...s]));
    for (const e of nowUsers) last30.add(e.actorId);
    const users = nowUsers.map((e) => byId.get(e.actorId) as PartnerOnlineUser);
    return {
      available: true,
      at: at.toISOString(),
      now: nowUsers.length,
      last30: last30.size,
      minutes: starts.map((m) => ({ at: new Date(m).toISOString(), users: perMinute.get(m)?.size ?? 0 })),
      countries: await this.countries(nowUsers),
      sources: await this.sources(partner, users, at),
      content: await contentNowOf(this.deps.contentNow, { db: this.db, tenantId: partner.tenantId, users: nowUsers.map((e): OnlineUser => ({ userId: e.actorId, meta: e.meta })) }, CONTENT_ROWS),
    };
  }

  private async countries(online: ReadonlyArray<{ actorId: string; meta: Record<string, unknown> }>): Promise<RealtimeView['countries']> {
    const missing = online.filter((e) => countryOfMeta(e.meta) === null).map((e) => e.actorId);
    const first = await firstCountriesOf(this.db, missing);
    const counts = new Map<string | null, number>();
    for (const e of online) {
      const c = countryOfMeta(e.meta) ?? first.get(e.actorId) ?? null;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    // A user without a country goes last among equal counts.
    const order = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);
    return [...counts.entries()].map(([country, users]) => ({ country, users })).sort((a, b) => b.users - a.users || order(a.country, b.country));
  }

  private async sources(partner: PartnerRow, users: readonly PartnerOnlineUser[], at: Date): Promise<RealtimeView['sources']> {
    const campaignOf = await campaignsOfUsers(this.db, partner.id, users.map((u) => u.userId), utcDay(at));
    return {
      kind: tally(users, (u) => ({ key: u.linkKind, label: KIND_LABELS[u.linkKind] ?? u.linkKind })),
      channel: tally(users, (u) => (u.channel === null ? { key: '', label: 'No channel' } : { key: u.channel, label: u.channel })),
      link: tally(users, (u) => ({ key: u.linkId, label: u.linkName })),
      campaign: tally(users, (u) => {
        const c = campaignOf.get(u.userId);
        return c === undefined ? { key: '', label: 'No campaign' } : { key: c.id, label: c.name };
      }),
    };
  }
}

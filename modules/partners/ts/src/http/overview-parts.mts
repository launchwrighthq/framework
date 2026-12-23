// The parts of the partner Overview: each reads the facts of one partner in one window, and each
// can narrow to a set of links (one link, or the links of one bot). Days are UTC days. Money is in
// minor units of the partner currency.
import { devices } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, asc, eq, gte, inArray, isNotNull, lt, type SQL, sql } from 'drizzle-orm';
import { facts, ledger, links, type PartnerRow } from '../schema.mts';
import type { Window } from '../services/facts-range.mts';
import { goalFacts } from '../services/figure-marks.mts';
import { EARNING_KINDS } from '../services/ledger-read.mts';

/** What every part reads: the partner, the window and the links that narrow it, or null for every link. */
export interface PartQuery {
  partner: PartnerRow;
  window: Window;
  linkIds: readonly string[] | null;
  /** The fact kinds that the viewer may not see: a goal among them counts nowhere. */
  hidden: ReadonlySet<string>;
}

/** The rows of `column` in `ids`. An empty set matches no row. */
function inLinks(column: typeof facts.linkId | typeof links.id, ids: readonly string[]): SQL {
  return ids.length === 0 ? sql`false` : inArray(column, [...ids]);
}

export interface Tiles {
  opens: number;
  newUsers: number;
  goalMet: number;
  payingUsers: number;
  payments: number;
  revenueMinor: number;
}

export interface ActiveDay {
  day: string;
  active: number;
  new: number;
  returning: number;
}

export interface DailyDay {
  day: string;
  registered: number;
  goalMet: number;
  paidFirst: number;
}

export interface GeoRow {
  country: string | null;
  users: number;
  revenueMinor: number;
}

export interface PaymentDay {
  day: string;
  payments: number;
  revenueMinor: number;
  earnedMinor: number;
}

export interface LinkRowFigures {
  id: string;
  code: number;
  name: string;
  opens: number;
  newUsers: number;
  paying: number;
  revenueMinor: number;
}

const dayOf = (column: SQL | typeof facts.createdAt | typeof ledger.earnedAt): SQL<string> => sql<string>`to_char(date_trunc('day', ${column} at time zone 'UTC'), 'YYYY-MM-DD')`;

function inWindow(column: typeof facts.createdAt | typeof ledger.earnedAt, w: Window): SQL | undefined {
  return and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));
}

/** The facts of the partner in the window, narrowed to the link. */
const factsOf = (q: Omit<PartQuery, 'hidden'>): SQL | undefined => and(eq(facts.partnerId, q.partner.id), inWindow(facts.createdAt, q.window), q.linkIds === null ? undefined : inLinks(facts.linkId, q.linkIds));

/** The sum of the payment facts in the currency of the partner. */
const revenue = (q: PartQuery): SQL<string> =>
  sql<string>`coalesce(sum((${facts.payload}->>'amountMinor')::bigint) filter (where ${facts.kind} = 'user.paid' and ${facts.payload}->>'currency' = ${q.partner.currency}), 0)`;

const counted = (kind: string): SQL<number> => sql<number>`(count(*) filter (where ${facts.kind} = ${kind}))::int`;
const people = (filter: SQL): SQL<number> => sql<number>`(count(distinct ${facts.userId}) filter (where ${filter}))::int`;

export async function tilesOf(db: Db, q: PartQuery): Promise<Tiles> {
  const [row] = await db
    .select({
      opens: counted('link.clicked'),
      newUsers: counted('user.registered'),
      goalMet: people(goalFacts(q.hidden)),
      payingUsers: people(sql`${facts.kind} = 'user.paid'`),
      payments: counted('user.paid'),
      revenue: revenue(q),
    })
    .from(facts)
    .where(factsOf(q));
  return { opens: row?.opens ?? 0, newUsers: row?.newUsers ?? 0, goalMet: row?.goalMet ?? 0, payingUsers: row?.payingUsers ?? 0, payments: row?.payments ?? 0, revenueMinor: Number(row?.revenue ?? 0) };
}

/** Per day: the people with any fact, the people who registered and the people who came back. */
export async function activeOf(db: Db, q: Omit<PartQuery, 'hidden'>): Promise<ActiveDay[]> {
  const day = dayOf(facts.createdAt);
  const rows = await db
    .select({ day, active: people(sql`true`), new: people(sql`${facts.kind} = 'user.registered'`), returning: people(sql`${facts.kind} = 'user.returning'`) })
    .from(facts)
    .where(and(factsOf(q), isNotNull(facts.userId)))
    .groupBy(day)
    .orderBy(day);
  return rows;
}

/** Per sign-up day: the users who registered, then how many of them met a goal and paid, at any time later. */
export async function dailyOf(db: Db, q: PartQuery): Promise<DailyDay[]> {
  const joined = db
    .select({ userId: facts.userId, day: dayOf(facts.createdAt).as('day') })
    .from(facts)
    .where(and(factsOf(q), eq(facts.kind, 'user.registered')))
    .as('joined');
  const later = (filter: SQL): SQL<number> =>
    sql<number>`(count(*) filter (where exists (select 1 from ${facts} where ${facts.partnerId} = ${q.partner.id} and ${facts.userId} = ${joined.userId} and ${filter})))::int`;
  const rows = await db
    .select({ day: joined.day, registered: sql<number>`count(*)::int`, goalMet: later(goalFacts(q.hidden)), paidFirst: later(eq(facts.kind, 'user.paid_first')) })
    .from(joined)
    .groupBy(joined.day)
    .orderBy(joined.day);
  return rows;
}

/** Whether the viewer sees payments. Without them, the revenue neither adds a row nor orders the rows. */
export interface PartViewer {
  payments: boolean;
}

/** The users who registered in the window and the revenue of the window, by the country of the first device. */
export async function geoOf(db: Db, q: PartQuery, viewer: PartViewer): Promise<GeoRow[]> {
  const first = db
    .selectDistinctOn([devices.userId], { userId: devices.userId, country: sql<string | null>`${devices.firstPlace}->>'country'`.as('country') })
    .from(devices)
    .where(isNotNull(devices.userId))
    .orderBy(devices.userId, asc(devices.firstSeenAt))
    .as('first');
  const country = sql<string | null>`${first.country}`;
  const rows = await db
    .select({ country, users: people(sql`${facts.kind} = 'user.registered'`), revenue: revenue(q) })
    .from(facts)
    .leftJoin(first, eq(first.userId, facts.userId))
    .where(and(factsOf(q), inArray(facts.kind, ['user.registered', 'user.paid'])))
    .groupBy(country);
  return rows
    .map((r) => ({ country: r.country, users: r.users, revenueMinor: Number(r.revenue) }))
    .filter((r) => r.users > 0 || (viewer.payments && r.revenueMinor !== 0))
    .sort((a, b) => b.users - a.users || (viewer.payments ? b.revenueMinor - a.revenueMinor : 0) || (a.country ?? '').localeCompare(b.country ?? ''));
}

/** Per day: the payments, their sum and what the partner earned on the ledger. Links narrow the ledger to the users of those links. */
export async function paymentsOf(db: Db, q: PartQuery): Promise<PaymentDay[]> {
  const day = dayOf(facts.createdAt);
  const paid = await db
    .select({ day, payments: counted('user.paid'), revenue: revenue(q) })
    .from(facts)
    .where(and(factsOf(q), eq(facts.kind, 'user.paid')))
    .groupBy(day);
  const earnedDay = dayOf(ledger.earnedAt);
  const ofLink =
    q.linkIds === null ? undefined : sql`${ledger.userId} in (select ${facts.userId} from ${facts} where ${facts.partnerId} = ${q.partner.id} and ${inLinks(facts.linkId, q.linkIds)} and ${facts.kind} = 'user.registered')`;
  const earned = await db
    .select({ day: earnedDay, sum: sql<string>`coalesce(sum(${ledger.amountMinor}), 0)` })
    .from(ledger)
    .where(and(eq(ledger.partnerId, q.partner.id), inArray(ledger.kind, [...EARNING_KINDS]), inWindow(ledger.earnedAt, q.window), ofLink))
    .groupBy(earnedDay);
  const days = new Map<string, PaymentDay>();
  const at = (d: string): PaymentDay => days.get(d) ?? (days.set(d, { day: d, payments: 0, revenueMinor: 0, earnedMinor: 0 }).get(d) as PaymentDay);
  for (const p of paid) Object.assign(at(p.day), { payments: p.payments, revenueMinor: Number(p.revenue) });
  for (const e of earned) at(e.day).earnedMinor = Number(e.sum);
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** One row per live link and per deleted link with a fact in the window, the most new users first. */
export async function byLinkOf(db: Db, q: PartQuery, viewer: PartViewer): Promise<LinkRowFigures[]> {
  const figures = await db
    .select({ linkId: facts.linkId, opens: counted('link.clicked'), newUsers: counted('user.registered'), paying: people(sql`${facts.kind} = 'user.paid'`), revenue: revenue(q) })
    .from(facts)
    .where(and(factsOf(q), isNotNull(facts.linkId)))
    .groupBy(facts.linkId);
  const byId = new Map(figures.map((f) => [f.linkId as string, f]));
  const rows = await db
    .select({ id: links.id, code: links.code, name: links.name, archivedAt: links.archivedAt })
    .from(links)
    .where(and(eq(links.partnerId, q.partner.id), q.linkIds === null ? undefined : inLinks(links.id, q.linkIds)));
  return rows
    .filter((l) => l.archivedAt === null || byId.has(l.id))
    .map((l) => {
      const f = byId.get(l.id);
      return { id: l.id, code: l.code, name: l.name, opens: f?.opens ?? 0, newUsers: f?.newUsers ?? 0, paying: f?.paying ?? 0, revenueMinor: Number(f?.revenue ?? 0) };
    })
    .sort((a, b) => b.newUsers - a.newUsers || (viewer.payments ? b.revenueMinor - a.revenueMinor : 0) || a.code - b.code);
}

/** The window of the same length that ends where `w` starts, or null for an open window. */
export function priorWindow(w: Window, now: Date): Window | null {
  if (w.from === null) return null;
  const end = (w.to ?? now).getTime();
  const length = end - w.from.getTime();
  return { from: new Date(w.from.getTime() - length), to: w.from };
}

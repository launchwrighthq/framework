// The facts of a partner: what a user of the partner did, written once per hook. The unique keys of
// `partners.events` decide: a second write of one fact inserts nothing, also from a second replica.
// Each new fact runs the fact hooks in its transaction, such as the deliveries of an integration.
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, count, desc, eq, gte, inArray, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { factRecorded } from '../events.mts';
import { type FactRow, facts, links, partners } from '../schema.mts';
import { goalNumberOf } from './facts-kinds.mts';
import type { Window } from './facts-range.mts';
import type { FactKind } from './registries.mts';

export interface NewFact {
  tenantId: string;
  partnerId: string;
  /** Null only for the click of a visitor with no user of the partner. */
  userId: string | null;
  kind: string;
  /** Ignored for a kind of one fact per user, which stores an empty subject. */
  subject?: string;
  linkId?: string | null;
  payload?: Record<string, unknown>;
  at?: Date;
}

/** Work that runs in the transaction of each new fact, as the tenant of the fact. */
export interface FactHook {
  readonly name: string;
  recorded(tx: Db, fact: FactRow): Promise<void>;
}

/** The fact hook that emits `partners.fact` in the transaction of each new fact. */
export function factEventHook(events: () => Pick<EventBus, 'emit'>): FactHook {
  return {
    name: 'partners.events.fact',
    recorded: (tx, f) =>
      events().emit(factRecorded, { factId: f.id, partnerId: f.partnerId, tenantId: f.tenantId, userId: f.userId, kind: f.kind, subject: f.subject, linkId: f.linkId, at: f.createdAt.toISOString() }, { tx }),
  };
}

/** The partner link that brought a user: the claim of the user names it. */
export interface Attribution {
  partnerId: string;
  linkId: string;
  claimId: string;
  claimedAt: Date;
  clickId: string | null;
  params: Record<string, string> | null;
}

/** True when the claim stood at `at`. A partner earns nothing from what a user did before the claim. */
export const claimedBy = (found: Pick<Attribution, 'claimedAt'>, at: Date): boolean => found.claimedAt <= at;

export interface FactQuery {
  window: Window;
  kinds?: readonly string[];
  linkId?: string;
  userId?: string;
  clickId?: string;
  page: number;
  pageSize: number;
}

export interface FactDeps {
  kinds: NamedRegistry<FactKind>;
  hooks: NamedRegistry<FactHook>;
}

/** The click id of a fact: its payload field, or the subject `k:<click id>`. */
export const clickIdOf = (f: Pick<FactRow, 'payload' | 'subject'>): string | null =>
  typeof f.payload.clickId === 'string' ? f.payload.clickId : f.subject.startsWith('k:') ? f.subject.slice(2) : null;

/** The attribution of a user: a claim that is not rejected, through a link of a live partner. Null for anyone else. */
export async function attributionOf(db: Db, tenantId: string, userId: string): Promise<Attribution | null> {
  const [row] = await db
    .select({ partnerId: links.partnerId, linkId: links.id, claimId: claims.id, claimedAt: claims.claimedAt, clickId: claims.clickId, params: claims.params })
    .from(claims)
    .innerJoin(links, eq(links.id, claims.partnerLinkId))
    .innerJoin(partners, and(eq(partners.id, links.partnerId), ne(partners.status, 'removed')))
    .where(and(eq(claims.tenantId, tenantId), eq(claims.inviteeId, userId), ne(claims.state, 'rejected')))
    .limit(1);
  return row ?? null;
}

/** The conditions of a fact query, without the page. */
export function factWhere(partnerId: string, q: Omit<FactQuery, 'page' | 'pageSize'>): SQL | undefined {
  return and(
    eq(facts.partnerId, partnerId),
    q.window.from === null ? undefined : gte(facts.createdAt, q.window.from),
    q.window.to === null ? undefined : lt(facts.createdAt, q.window.to),
    q.kinds === undefined || q.kinds.length === 0 ? undefined : inArray(facts.kind, [...q.kinds]),
    q.linkId === undefined ? undefined : eq(facts.linkId, q.linkId),
    q.userId === undefined ? undefined : eq(facts.userId, q.userId),
    q.clickId === undefined ? undefined : or(eq(facts.subject, `k:${q.clickId}`), sql`${facts.payload}->>'clickId' = ${q.clickId}`),
  );
}

export class FactService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: FactDeps,
  ) {}

  /** The kind of a name: a registered kind, or `goal.<number>`. An unknown name throws `partners.fact.kind`. */
  kindOf(name: string): FactKind {
    const found = this.deps.kinds.find(name);
    if (found !== undefined) return found;
    const goal = goalNumberOf(name);
    if (goal !== null) return { name, label: `Goal ${goal}`, once: true };
    throw new LaunchwrightError('partners.fact.kind', `No fact kind "${name}" is registered. Register it in FACT_KINDS.`, { context: { kind: name } });
  }

  /**
   * Writes one fact and runs the fact hooks, in one transaction. Gives the new row, or null when
   * the fact stood already. A kind of one fact per user needs a user.
   */
  async record(fact: NewFact, opts: WriteOptions = {}): Promise<FactRow | null> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.record(fact, { tx }));
    const tx = opts.tx;
    const once = this.kindOf(fact.kind).once === true;
    if (once && fact.userId === null) {
      throw new LaunchwrightError('partners.fact.user', `A fact of kind ${fact.kind} needs a user.`, { context: { kind: fact.kind, partnerId: fact.partnerId } });
    }
    const [row] = await tx
      .insert(facts)
      .values({
        tenantId: fact.tenantId,
        partnerId: fact.partnerId,
        userId: fact.userId,
        kind: fact.kind,
        subject: once ? '' : (fact.subject ?? ''),
        linkId: fact.linkId ?? null,
        payload: fact.payload ?? {},
        ...(fact.at !== undefined ? { createdAt: fact.at } : {}),
      })
      .onConflictDoNothing()
      .returning();
    if (row === undefined) return null;
    for (const hook of this.deps.hooks.list()) await asTenant(row.tenantId, () => hook.recorded(tx, row));
    return row;
  }

  /** One page of the facts of a partner, the newest first, and the count of all that match. */
  async page(partnerId: string, q: FactQuery): Promise<{ rows: FactRow[]; total: number }> {
    const where = factWhere(partnerId, q);
    const [rows, [total]] = await Promise.all([
      this.db
        .select()
        .from(facts)
        .where(where)
        .orderBy(desc(facts.createdAt), desc(facts.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(facts).where(where),
    ]);
    return { rows, total: total?.n ?? 0 };
  }

  /** The facts of one user of a partner, the oldest first. */
  timeline(partnerId: string, userId: string, limit = 200): Promise<FactRow[]> {
    return this.db
      .select()
      .from(facts)
      .where(and(eq(facts.partnerId, partnerId), eq(facts.userId, userId)))
      .orderBy(asc(facts.createdAt), asc(facts.id))
      .limit(limit);
  }
}

// The A/B test service. The server picks the group; nothing is stored at
// pick time. A person who has an exposure keeps the group of the first one, so the group of a
// visitor carries over to the user at sign-in and a split change does not move them.
import { type ConfigService, pickWeighted } from '@launchwrighthq/config';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, type Interval, LaunchwrightError, newcombe, systemClock, wilson } from '@launchwrighthq/kernel';
import { and, eq, lt, sql, type SQL } from 'drizzle-orm';
import { abtestsEvents as ev } from '../schema.mts';
import type { AbtestCatalog, AbtestDef, GoalScope, Split } from './catalog.mts';
import { evenWeights } from './catalog.mts';
import type { ProofSigner } from './proof.mts';

/** Who sees a test: a signed-in user or, before sign-in, a visitor of `auth`. */
export type Subject = { tenantId: string; userId: string } | { tenantId: string; visitorId: string };

export const subjectIdOf = (s: Subject): string => ('userId' in s ? s.userId : s.visitorId);

/** The launch answer: the group of each test that is on, and a proof for every test. */
export interface Launch {
  groups: Record<string, string>;
  proofs: Record<string, string>;
}

export interface ExposureInput {
  exposureId: string;
  test: string;
  surface: string;
  /** The group the client drew, with its proof. Absent: the server picks. */
  group?: string;
  proof?: string | undefined;
  subjectRef?: string;
}

export interface ActionInput {
  exposureId: string;
  test: string;
  action: string;
  surface: string;
}

export interface GroupResult {
  group: string;
  /** People whose first exposure in the range was in this group. */
  exposed: number;
  /** Their exposures in this group. A later exposure in another group counts nowhere. */
  impressions: number;
  /** People per action. */
  actions: Record<string, number>;
}

export interface GoalResult {
  goal: string;
  groups: Array<{ group: string; reached: number; rate: number; interval: Interval; difference: (Interval & { value: number }) | null }>;
  /** People whose goal window had not closed at the end of the range. */
  stillOpen: number;
}

export interface Results {
  test: string;
  groups: GroupResult[];
  goals: GoalResult[];
}

export interface AbtestsDeps {
  db: Db;
  catalog: AbtestCatalog;
  config: ConfigService;
  signer: ProofSigner;
  /** The surfaces that an event may name (config `abtests.surfaces`). */
  surfaces: readonly string[];
  clock?: Clock;
}

/** A refusal that a route gives with its status. */
function refused(status: number, code: string, message: string, context: Record<string, unknown> = {}): HttpError {
  return new HttpError(status, code, message, { context });
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

const subjectIs = (s: Subject): SQL => ('userId' in s ? eq(ev.userId, s.userId) : eq(ev.visitorId, s.visitorId));

/** The A/B tests of the app (token `ABTESTS`). */
export class AbtestService {
  readonly catalog: AbtestCatalog;
  private readonly clock: Clock;

  constructor(private readonly deps: AbtestsDeps) {
    this.catalog = deps.catalog;
    this.clock = deps.clock ?? systemClock;
  }

  /**
   * The split in force of `test` in a tenant: the tenant row, else the global row, else the
   * default. An invalid winning row gives off with even weights.
   */
  split(test: string, tenantId?: string): Split {
    const def = this.catalog.get(test);
    return this.deps.config.get<Split>(def.key, tenantId === undefined ? {} : { tenantId }) ?? { enabled: false, weights: evenWeights(def.groups) };
  }

  /** The group of the hash: off gives the control; on gives `pickWeighted` over `<test>:<subject id>`. No read, no write. */
  groupFor(test: string, subjectId: string, tenantId?: string): string {
    const def = this.catalog.get(test);
    const { enabled, weights } = this.split(test, tenantId);
    const control = def.groups[0];
    if (!enabled) return control;
    return pickWeighted(def.groups.map((group) => ({ group, weight: weights[group] ?? 0 })), `${test}:${subjectId}`).group;
  }

  /** The group of the first exposure of the subject per test. */
  async firstGroups(subject: Subject, db: Db = this.deps.db): Promise<Map<string, string>> {
    const rows = rowsOf<{ test: string; group_name: string }>(
      await db.execute(
        sql`select distinct on (test) test, group_name from ${ev} where tenant_id = ${subject.tenantId} and kind = 'exposed' and ${'userId' in subject ? sql`user_id = ${subject.userId}` : sql`visitor_id = ${subject.visitorId}`} order by test, at, id`,
      ),
    );
    return new Map(rows.map((r) => [r.test, r.group_name]));
  }

  /** The group that the subject sees now: control while off, else the group of the first exposure, else the hash. */
  private drawn(test: string, subject: Subject, firsts: Map<string, string>): string {
    const def = this.catalog.get(test);
    if (!this.split(test, subject.tenantId).enabled) return def.groups[0];
    const first = firsts.get(test);
    return first !== undefined && (def.groups as readonly string[]).includes(first) ? first : this.groupFor(test, subjectIdOf(subject), subject.tenantId);
  }

  /** The group of `test` that the launch answer gives the subject, for a sender outside the app such as a campaign. */
  async groupOf(test: string, subject: Subject): Promise<string> {
    return this.drawn(test, subject, await this.firstGroups(subject));
  }

  /** The launch answer of the subject. A product session answer can carry it too. */
  async launch(subject: Subject): Promise<Launch> {
    const firsts = await this.firstGroups(subject);
    const now = this.clock.now();
    const groups: Record<string, string> = {};
    const proofs: Record<string, string> = {};
    for (const def of this.catalog.list()) {
      const group = this.drawn(def.name, subject, firsts);
      if (this.split(def.name, subject.tenantId).enabled) groups[def.name] = group;
      proofs[def.name] = this.deps.signer.sign(def.name, subjectIdOf(subject), group, now);
    }
    return { groups, proofs };
  }

  /** True when `proof` signs `group` of `test` for the subject id and has not expired. */
  proven(test: string, subjectId: string, group: string, proof: string | undefined): boolean {
    return this.catalog.has(test) && this.deps.signer.verify(test, subjectId, group, proof, this.clock.now());
  }

  private checkSurface(surface: string): void {
    if (!this.deps.surfaces.includes(surface)) {
      throw refused(400, 'abtests.surface.unknown', `Surface "${surface}" is not in abtests.surfaces (${this.deps.surfaces.join(', ')}).`, { surface });
    }
  }

  private known(test: string): AbtestDef {
    if (!this.catalog.has(test)) throw refused(400, 'abtests.test.unknown', `No A/B test "${test}".`, { test });
    return this.catalog.get(test);
  }

  /**
   * Records one exposure. A named group needs a valid proof, else `abtests.proof.invalid` (403)
   * and no row. Without a group the server draws one. A second post of one exposure id saves
   * nothing. Gives the group recorded.
   */
  async recordExposure(subject: Subject, input: ExposureInput, opts: WriteOptions = {}): Promise<string> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').recordExposure(subject, input);
    const def = this.known(input.test);
    this.checkSurface(input.surface);
    let group: string;
    if (input.group !== undefined) {
      if (!(def.groups as readonly string[]).includes(input.group) || !this.proven(def.name, subjectIdOf(subject), input.group, input.proof)) {
        throw refused(403, 'abtests.proof.invalid', `The proof of group "${input.group}" of test "${def.name}" is not valid.`, { test: def.name });
      }
      group = input.group;
    } else {
      group = this.drawn(def.name, subject, await this.firstGroups(subject));
    }
    await this.deps.db
      .insert(ev)
      .values({
        tenantId: subject.tenantId,
        exposureId: input.exposureId,
        kind: 'exposed',
        ...('userId' in subject ? { userId: subject.userId } : { visitorId: subject.visitorId }),
        test: def.name,
        groupName: group,
        subjectRef: input.subjectRef ?? null,
        surface: input.surface,
        at: this.clock.date(),
      })
      .onConflictDoNothing();
    return group;
  }

  /**
   * Records one action. It takes the group of its exposure row of the same subject and test,
   * never from the client. Without that row it saves nothing and gives false. A second press of
   * one action under one exposure saves nothing more.
   */
  async recordAction(subject: Subject, input: ActionInput, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').recordAction(subject, input);
    const def = this.known(input.test);
    this.checkSurface(input.surface);
    if (!(def.actions ?? []).includes(input.action)) {
      throw refused(400, 'abtests.action.unknown', `Test "${def.name}" has no action "${input.action}".`, { test: def.name, action: input.action });
    }
    const [exposure] = await this.deps.db
      .select({ group: ev.groupName })
      .from(ev)
      .where(and(eq(ev.tenantId, subject.tenantId), eq(ev.exposureId, input.exposureId), eq(ev.kind, 'exposed'), eq(ev.test, def.name), subjectIs(subject)))
      .limit(1);
    if (exposure === undefined) return false;
    await this.deps.db
      .insert(ev)
      .values({
        tenantId: subject.tenantId,
        exposureId: input.exposureId,
        kind: 'action',
        action: input.action,
        ...('userId' in subject ? { userId: subject.userId } : { visitorId: subject.visitorId }),
        test: def.name,
        groupName: exposure.group,
        surface: input.surface,
        at: this.clock.date(),
      })
      .onConflictDoNothing();
    return true;
  }

  /** Deletes the rows older than `keepDays`. Gives the rows deleted. */
  async prune(keepDays: number, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').prune(keepDays);
    const cut = new Date(this.clock.now() - keepDays * 86_400_000);
    const gone = await this.deps.db.delete(ev).where(lt(ev.at, cut)).returning({ id: ev.id });
    return gone.length;
  }

  /** The people of each group at their first exposure in `[from, to)`, with actions, goals, Wilson and Newcombe intervals. */
  async results(test: string, q: { tenantId: string; from?: Date; to?: Date }): Promise<Results> {
    const def = this.catalog.get(test);
    const end = q.to ?? this.clock.date();
    const firstEnd = new Date(Math.min(end.getTime(), this.clock.now()));
    const range = sql`${q.from === undefined ? sql`` : sql` and at >= ${q.from}`}${q.to === undefined ? sql`` : sql` and at < ${q.to}`}`;
    const firsts = sql`select distinct on (coalesce(user_id, visitor_id)) coalesce(user_id, visitor_id) as subject, user_id, visitor_id, group_name, at as first_at from ${ev} where tenant_id = ${q.tenantId} and test = ${def.name} and kind = 'exposed'${range} order by coalesce(user_id, visitor_id), at, id`;
    const goals = def.goals ?? [];
    const terms = goals.map((g, i) => {
      if ('action' in g) {
        const reached = sql`exists (select 1 from ${ev} as a where a.tenant_id = ${q.tenantId} and a.test = ${def.name} and a.kind = 'action' and a.action = ${g.action} and coalesce(a.user_id, a.visitor_id) = f.subject and a.group_name = f.group_name)`;
        return sql`, count(*) filter (where ${reached})::int as reached${sql.raw(String(i))}, 0 as open${sql.raw(String(i))}`;
      }
      const until = sql`(f.first_at + (${g.windowMs} * interval '1 millisecond'))`;
      const scope: GoalScope = { tenantId: sql`${q.tenantId}::uuid`, userId: sql`f.user_id`, visitorId: sql`f.visitor_id`, firstAt: sql`f.first_at`, until };
      return sql`, count(*) filter (where ${g.reached(scope)})::int as reached${sql.raw(String(i))}, count(*) filter (where ${until} > ${firstEnd})::int as open${sql.raw(String(i))}`;
    });
    const people = rowsOf<Record<string, unknown>>(
      await this.deps.db.execute(sql`with f as (${firsts}) select f.group_name, count(*)::int as exposed${sql.join(terms, sql``)} from f group by f.group_name`),
    );
    const impressions = rowsOf<{ group_name: string; n: number }>(
      await this.deps.db.execute(
        sql`with f as (${firsts}) select f.group_name, count(*)::int as n from ${ev} as x join f on coalesce(x.user_id, x.visitor_id) = f.subject and x.group_name = f.group_name where x.tenant_id = ${q.tenantId} and x.test = ${def.name} and x.kind = 'exposed'${q.from === undefined ? sql`` : sql` and x.at >= ${q.from}`}${q.to === undefined ? sql`` : sql` and x.at < ${q.to}`} group by f.group_name`,
      ),
    );
    const actions = rowsOf<{ group_name: string; action: string; n: number }>(
      await this.deps.db.execute(
        sql`with f as (${firsts}) select f.group_name, a.action, count(distinct f.subject)::int as n from ${ev} as a join f on coalesce(a.user_id, a.visitor_id) = f.subject and a.group_name = f.group_name where a.tenant_id = ${q.tenantId} and a.test = ${def.name} and a.kind = 'action' group by f.group_name, a.action`,
      ),
    );
    const byGroup = new Map(people.map((r) => [r.group_name as string, r]));
    const groups: GroupResult[] = def.groups.map((group) => ({
      group,
      exposed: Number(byGroup.get(group)?.exposed ?? 0),
      impressions: impressions.find((r) => r.group_name === group)?.n ?? 0,
      actions: Object.fromEntries((def.actions ?? []).map((a) => [a, actions.find((r) => r.group_name === group && r.action === a)?.n ?? 0])),
    }));
    const goalResults: GoalResult[] = goals.map((g, i) => {
      const counts = groups.map((gr) => ({ group: gr.group, exposed: gr.exposed, reached: Number(byGroup.get(gr.group)?.[`reached${i}`] ?? 0) }));
      const control = counts[0] as { reached: number; exposed: number };
      return {
        goal: g.name,
        groups: counts.map((c, j) => ({
          group: c.group,
          reached: c.reached,
          rate: c.exposed > 0 ? c.reached / c.exposed : 0,
          interval: wilson(c.reached, c.exposed),
          difference: j === 0 ? null : newcombe(control, c),
        })),
        stillOpen: people.reduce((s, r) => s + Number(r[`open${i}`] ?? 0), 0),
      };
    });
    return { test: def.name, groups, goals: goalResults };
  }

  /** The people exposed per test in the tenant, for the console list. */
  async exposedPeople(tenantId: string): Promise<Map<string, number>> {
    const rows = rowsOf<{ test: string; n: number }>(
      await this.deps.db.execute(sql`select test, count(distinct coalesce(user_id, visitor_id))::int as n from ${ev} where tenant_id = ${tenantId} and kind = 'exposed' group by test`),
    );
    return new Map(rows.map((r) => [r.test, r.n]));
  }

  /**
   * Writes the split of `test` through `config` with the actor and the reason, so the change has
   * its audit row with the scope. Without `tenantId` it writes the global row, which every tenant
   * without its own row reads; with it, the row of that tenant. Throws `abtests.split.invalid`
   * when the weights do not name exactly the groups or do not add up to 100.
   */
  async writeSplit(test: string, split: Split, actor: string, reason: string, tenantId?: string): Promise<void> {
    const def = this.catalog.get(test);
    try {
      await this.deps.config.set(def.key, split, actor, reason, tenantId === undefined ? {} : { scope: 'tenant', scopeId: tenantId });
    } catch (cause) {
      if (cause instanceof LaunchwrightError && cause.code === 'config.value.invalid') {
        throw new HttpError(400, 'abtests.split.invalid', `The split of test "${def.name}" is not valid: ${cause.message}`, { cause, context: { test: def.name } });
      }
      throw cause;
    }
  }
}

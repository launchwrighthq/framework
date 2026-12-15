// The funnels of a partner: step lists over its facts. A person counts at a step with a fact of one
// of its kinds in the window, also without the earlier steps. A visitor with no user counts by the
// subject of its click. The goal steps follow with `goals.read`. A step kind `landing:<kind>`
// counts the visitors of a landing page step, and a funnel with `linkKind` reads the facts of the
// links of that kind only.
import type { Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq, gte, inArray, lt, type SQL, sql } from 'drizzle-orm';
import { facts, landingEvents, links, type TrackingLinkKind } from '../schema.mts';
import { goalKind } from './facts-kinds.mts';
import type { Window } from './facts-range.mts';
import type { GoalService } from './goals.mts';
import type { Funnel, FunnelStep } from './registries.mts';

/** The framework funnel of a link: opened, registered, pressed buy, paid, paid again. */
export const LINK_FUNNEL: Funnel = {
  name: 'link',
  label: 'Link',
  steps: [
    { key: 'opened', label: 'Opened', kinds: ['link.clicked', 'bot.started'] },
    { key: 'registered', label: 'Registered', kinds: ['user.registered'] },
    { key: 'checkout', label: 'Pressed buy', kinds: ['checkout.started'] },
    { key: 'paid', label: 'Paid', kinds: ['user.paid_first'] },
    { key: 'paid_again', label: 'Paid again', kinds: ['user.paid'], times: 2 },
  ],
};

/** A funnel of the framework that reads the links of one kind only. */
export interface LinkKindFunnel extends Funnel {
  readonly linkKind: TrackingLinkKind;
}

/** A link id that no row holds, so an empty list of `linkIds` stays a valid `in` list that matches nothing. */
const NO_LINK = '00000000-0000-0000-0000-000000000000';

/** The prefix of a step kind that names a step of the landing page funnel instead of a fact. */
export const LANDING_STEP = 'landing:';

/** The framework funnel of the landing links: visitors, tapped a button, registered, paid. */
export const LANDING_FUNNEL: LinkKindFunnel = {
  name: 'landing',
  label: 'Landing',
  linkKind: 'landing',
  steps: [
    { key: 'visitors', label: 'Visitors', kinds: [`${LANDING_STEP}view`] },
    { key: 'tapped', label: 'Tapped', kinds: [`${LANDING_STEP}cta`, `${LANDING_STEP}tg`] },
    { key: 'registered', label: 'Registered', kinds: ['user.registered'] },
    { key: 'paid', label: 'Paid', kinds: ['user.paid_first'] },
  ],
};

const linkKindOf = (f: Funnel): TrackingLinkKind | undefined => (f as Partial<LinkKindFunnel>).linkKind;

export interface FunnelQuery {
  funnel: string;
  window: Window;
  linkId?: string;
  /** Narrows to the facts of these links, such as every link of one bot. An empty list counts nothing. */
  linkIds?: readonly string[];
  /** Adds one step per live goal. */
  goals: boolean;
}

export interface FunnelStepCount {
  key: string;
  label: string;
  people: number;
}

export interface FunnelView {
  name: string;
  label: string;
  steps: FunnelStepCount[];
}

export class FunnelService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { funnels: NamedRegistry<Funnel>; goals: GoalService },
  ) {}

  /** The funnels of the app: name and label, for a picker. */
  names(): Array<{ name: string; label: string }> {
    return this.deps.funnels.list().map((f) => ({ name: f.name, label: f.label }));
  }

  /** The counts of one funnel. An unknown funnel throws `partners.funnel.unknown`. */
  async read(partnerId: string, q: FunnelQuery): Promise<FunnelView> {
    const funnel = this.deps.funnels.get(q.funnel);
    const goalSteps: FunnelStep[] = q.goals ? (await this.deps.goals.live(partnerId)).map((g) => ({ key: goalKind(g.number), label: g.name, kinds: [goalKind(g.number)] })) : [];
    const steps: FunnelStepCount[] = [];
    const kind = linkKindOf(funnel);
    for (const step of [...funnel.steps, ...goalSteps]) {
      const page = step.kinds.filter((k) => k.startsWith(LANDING_STEP)).map((k) => k.slice(LANDING_STEP.length));
      const people = page.length > 0 ? await this.visitors(partnerId, page, q) : await this.count(partnerId, step, q, kind);
      steps.push({ key: step.key, label: step.label, people });
    }
    return { name: funnel.name, label: funnel.label, steps };
  }

  /** The links of the partner of one kind, as a subquery. */
  private linksOfKind(partnerId: string, kind: TrackingLinkKind) {
    return this.db
      .select({ id: links.id })
      .from(links)
      .where(and(eq(links.partnerId, partnerId), eq(links.kind, kind)));
  }

  /** The visitors with a landing page step of `kinds` on the links of the partner in the window. */
  private async visitors(partnerId: string, kinds: readonly string[], q: FunnelQuery): Promise<number> {
    const where: SQL | undefined = and(
      inArray(landingEvents.linkId, this.linksOfKind(partnerId, 'landing')),
      inArray(landingEvents.kind, [...kinds]),
      q.window.from === null ? undefined : gte(landingEvents.at, q.window.from),
      q.window.to === null ? undefined : lt(landingEvents.at, q.window.to),
      q.linkId === undefined ? undefined : eq(landingEvents.linkId, q.linkId),
      q.linkIds === undefined ? undefined : inArray(landingEvents.linkId, [...q.linkIds, NO_LINK]),
    );
    const [row] = await this.db.select({ n: sql<number>`count(distinct ${landingEvents.visitor})::int` }).from(landingEvents).where(where);
    return row?.n ?? 0;
  }

  private async count(partnerId: string, step: FunnelStep, q: FunnelQuery, kind: TrackingLinkKind | undefined): Promise<number> {
    const person = sql<string>`coalesce(${facts.userId}::text, ${facts.subject})`;
    const where = and(
      eq(facts.partnerId, partnerId),
      inArray(facts.kind, [...step.kinds]),
      q.window.from === null ? undefined : gte(facts.createdAt, q.window.from),
      q.window.to === null ? undefined : lt(facts.createdAt, q.window.to),
      q.linkId === undefined ? undefined : eq(facts.linkId, q.linkId),
      q.linkIds === undefined ? undefined : inArray(facts.linkId, [...q.linkIds, NO_LINK]),
      kind === undefined ? undefined : inArray(facts.linkId, this.linksOfKind(partnerId, kind)),
    );
    const people = this.db
      .select({ one: sql<number>`1`.as('one') })
      .from(facts)
      .where(where)
      .groupBy(person)
      .having(sql`count(*) >= ${step.times ?? 1}`)
      .as('people');
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(people);
    return row?.n ?? 0;
  }
}

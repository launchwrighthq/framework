// The funnels of a partner: step lists over its facts. A person counts at a step with a fact of one
// of its kinds in the window, also without the earlier steps. A visitor with no user counts by the
// subject of its click. The goal steps follow with `goals.read`.
import type { Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { facts } from '../schema.mts';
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

export interface FunnelQuery {
  funnel: string;
  window: Window;
  linkId?: string;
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
    for (const step of [...funnel.steps, ...goalSteps]) steps.push({ key: step.key, label: step.label, people: await this.count(partnerId, step, q) });
    return { name: funnel.name, label: funnel.label, steps };
  }

  private async count(partnerId: string, step: FunnelStep, q: FunnelQuery): Promise<number> {
    const person = sql<string>`coalesce(${facts.userId}::text, ${facts.subject})`;
    const where = and(
      eq(facts.partnerId, partnerId),
      inArray(facts.kind, [...step.kinds]),
      q.window.from === null ? undefined : gte(facts.createdAt, q.window.from),
      q.window.to === null ? undefined : lt(facts.createdAt, q.window.to),
      q.linkId === undefined ? undefined : eq(facts.linkId, q.linkId),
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

// The page funnel of the landings: a visitor writes each step once per placement, so a replay or a
// second tab adds nothing. The funnel of a landing link counts the visitors at each step per
// variant, then the users who registered through the variant and the ones who paid.
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, count, countDistinct, eq, gte, inArray, lt, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { facts, LANDING_EVENT_KINDS, type LandingEventKind, landingEvents } from '../schema.mts';
import type { Window } from './facts-range.mts';

/** One step of a visitor. `visitor` is the visitor id of `auth`, or `u:<user id>` for a signed-in user. */
export interface LandingStep {
  tenantId: string;
  placementId: string;
  landingId: string;
  variant: string;
  linkId: string;
  visitor: string;
  kind: LandingEventKind;
  clickId?: string | null;
  language?: string | null;
}

/** The counts of one variant of a landing link. */
export interface VariantFunnel {
  landingId: string;
  variant: string;
  steps: Record<LandingEventKind, number>;
  /** The users who registered through the variant. */
  registered: number;
  /** Of them, the users who paid. */
  paid: number;
}

const inWindow = (column: PgColumn, w: Window): SQL | undefined => and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));

const emptySteps = (): Record<LandingEventKind, number> => Object.fromEntries(LANDING_EVENT_KINDS.map((k) => [k, 0])) as Record<LandingEventKind, number>;

export class LandingEventService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { clock?: Clock } = {},
  ) {}

  /** Writes a step. Gives false when the visitor wrote this step on this placement before. */
  async record(step: LandingStep, tx: Db = this.db): Promise<boolean> {
    const [made] = await tx
      .insert(landingEvents)
      .values({ ...step, clickId: step.clickId ?? null, language: step.language ?? null, at: (this.deps.clock ?? systemClock).date() })
      .onConflictDoNothing({ target: [landingEvents.placementId, landingEvents.visitor, landingEvents.kind] })
      .returning({ id: landingEvents.id });
    return made !== undefined;
  }

  /** The funnel of a landing link in a window, one row per variant that a step or a claim names. */
  async funnel(linkId: string, window: Window): Promise<VariantFunnel[]> {
    const out = new Map<string, VariantFunnel>();
    const row = (landingId: string, variant: string): VariantFunnel => {
      const key = `${landingId}:${variant}`;
      const found = out.get(key) ?? { landingId, variant, steps: emptySteps(), registered: 0, paid: 0 };
      out.set(key, found);
      return found;
    };
    const steps = await this.db
      .select({ landingId: landingEvents.landingId, variant: landingEvents.variant, kind: landingEvents.kind, n: count() })
      .from(landingEvents)
      .where(and(eq(landingEvents.linkId, linkId), inWindow(landingEvents.at, window)))
      .groupBy(landingEvents.landingId, landingEvents.variant, landingEvents.kind);
    for (const s of steps) {
      if ((LANDING_EVENT_KINDS as readonly string[]).includes(s.kind)) row(s.landingId, s.variant).steps[s.kind as LandingEventKind] = s.n;
    }
    for (const c of await this.claimsOf(linkId, window)) {
      const r = row(c.landingId, c.variant);
      r.registered = c.registered;
      r.paid = c.paid;
    }
    return [...out.values()].sort((a, b) => a.landingId.localeCompare(b.landingId) || a.variant.localeCompare(b.variant));
  }

  /** The users who registered through each variant of the link in the window, and those of them who paid. */
  private async claimsOf(linkId: string, window: Window): Promise<Array<{ landingId: string; variant: string; registered: number; paid: number }>> {
    const rows = await this.db
      .select({ landingId: claims.landingId, variant: claims.variant, userId: claims.inviteeId })
      .from(claims)
      .where(and(eq(claims.partnerLinkId, linkId), inWindow(claims.claimedAt, window)));
    const named = rows.filter((r): r is { landingId: string; variant: string; userId: string } => r.landingId !== null && r.variant !== null);
    if (named.length === 0) return [];
    const payers = await this.db
      .select({ userId: facts.userId, n: countDistinct(facts.id) })
      .from(facts)
      .where(and(eq(facts.linkId, linkId), eq(facts.kind, 'user.paid_first'), inArray(facts.userId, named.map((r) => r.userId))))
      .groupBy(facts.userId);
    const paid = new Set(payers.map((p) => p.userId));
    const by = new Map<string, { landingId: string; variant: string; registered: number; paid: number }>();
    for (const r of named) {
      const key = `${r.landingId}:${r.variant}`;
      const found = by.get(key) ?? { landingId: r.landingId, variant: r.variant, registered: 0, paid: 0 };
      found.registered += 1;
      if (paid.has(r.userId)) found.paid += 1;
      by.set(key, found);
    }
    return [...by.values()];
  }
}

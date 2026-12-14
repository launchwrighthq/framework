// The API access of a partner: the switch of its keys, and its hourly limits per cost class. The
// operator sets both on the Terms tab. Every key and token of a partner shares its limits, counted
// in `RATE_STORE` of `http`, which the `ratelimit` module makes one store for every replica.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { HttpError, type RateStore } from '@launchwrighthq/http';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { type PartnerRow, partners } from '../schema.mts';
import { partnerError } from './errors.mts';

/** The cost classes of the partner API. Each has its own hourly bucket per partner. */
export const COST_CLASSES = ['light', 'heavy', 'write'] as const;
export type CostClass = (typeof COST_CLASSES)[number];

/** The calls per hour of each class when the terms of a partner name none. */
export const API_LIMITS: Readonly<Record<CostClass, number>> = { light: 50_000, heavy: 2_000, write: 300 };
/** The largest override per hour. */
export const API_LIMIT_MAX = 1_000_000;

const HOUR_MS = 3_600_000;

/** A change of the API terms. A limit of null goes back to the default. */
export interface ApiAccessPatch {
  enabled?: boolean | undefined;
  lightPerHour?: number | null | undefined;
  heavyPerHour?: number | null | undefined;
  writePerHour?: number | null | undefined;
}

export interface ApiAccessDeps {
  audit: () => AuditLog;
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

/** The hourly limits of a partner: its overrides, else the defaults. */
export function limitsOf(p: PartnerRow): Record<CostClass, number> {
  return { light: p.apiLightPerHour ?? API_LIMITS.light, heavy: p.apiHeavyPerHour ?? API_LIMITS.heavy, write: p.apiWritePerHour ?? API_LIMITS.write };
}

const snapshot = (p: PartnerRow): Record<string, unknown> => ({ apiEnabled: p.apiEnabled, apiLightPerHour: p.apiLightPerHour, apiHeavyPerHour: p.apiHeavyPerHour, apiWritePerHour: p.apiWritePerHour });

function checkLimit(field: string, value: number | null | undefined): void {
  if (value === undefined || value === null) return;
  if (!Number.isInteger(value) || value < 1 || value > API_LIMIT_MAX) throw partnerError(400, 'partners.api.limit', `${field} is a whole number from 1 to ${API_LIMIT_MAX}, or null.`, { field });
}

export class PartnerApiAccess {
  constructor(
    protected readonly db: Db,
    protected readonly deps: ApiAccessDeps,
  ) {}

  /** Sets the switch and the limits. Off refuses every key and deletes none. Writes `partners.partner.api`. */
  async set(partner: PartnerRow, patch: ApiAccessPatch, actor: Actor): Promise<PartnerRow> {
    checkLimit('lightPerHour', patch.lightPerHour);
    checkLimit('heavyPerHour', patch.heavyPerHour);
    checkLimit('writePerHour', patch.writePerHour);
    const set: Partial<PartnerRow> = {
      ...(patch.enabled !== undefined ? { apiEnabled: patch.enabled } : {}),
      ...(patch.lightPerHour !== undefined ? { apiLightPerHour: patch.lightPerHour } : {}),
      ...(patch.heavyPerHour !== undefined ? { apiHeavyPerHour: patch.heavyPerHour } : {}),
      ...(patch.writePerHour !== undefined ? { apiWritePerHour: patch.writePerHour } : {}),
    };
    const after = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(partners)
        .set({ ...set, updatedAt: (this.deps.clock ?? systemClock).date() })
        .where(eq(partners.id, partner.id))
        .returning();
      if (row === undefined) throw partnerError(404, 'partners.partner.unknown', `No partner ${partner.slug}.`, { partner: partner.slug });
      await this.deps.audit().record(
        { actor, action: 'partners.partner.api', entity: 'partners.partner', entityId: partner.id, before: snapshot(partner), after: snapshot(row), tenantId: partner.tenantId },
        { tx },
      );
      return row;
    });
    await this.deps.stamp?.(partner.id);
    return after;
  }
}

/**
 * Counts one call of a cost class against the hourly limit of the partner. Over it: 429
 * `partners.api.rate_limited` with `retry-after` in seconds.
 */
export async function chargeCall(store: RateStore, partner: PartnerRow, cost: CostClass, now: number): Promise<void> {
  const limit = limitsOf(partner)[cost];
  const hit = await store.hit(`partners.api:${partner.id}:${cost}`, HOUR_MS, now);
  if (hit.count <= limit) return;
  const wait = Math.max(1, Math.ceil((hit.resetAt - now) / 1000));
  throw new HttpError(429, 'partners.api.rate_limited', `At most ${limit} ${cost} calls an hour for this partner.`, {
    headers: { 'retry-after': String(wait) },
    context: { module: 'partners', cost, limit },
  });
}

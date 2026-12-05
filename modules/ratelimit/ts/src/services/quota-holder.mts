import type { Container } from '@launchwrighthq/kernel';
import { QUOTAS } from '../tokens.mts';
import type { QuotaItem } from './quota-plan.mts';
import { Quotas } from './quotas.mts';

/**
 * The quota hook of the queue (`EffectQuota`). `ctx.effect` reserves before `submitted` with the
 * effect id as `owner`, commits at `confirmed` and releases at `failed`. The quota sweep keeps a
 * hold whose owner effect is `submitted` or `uncertain`.
 */
export interface EffectQuota {
  reserve(items: readonly QuotaItem[], owner: string): Promise<{ id: string } | { refused: true; retryAfterMs: number }>;
  commit(id: string): Promise<void>;
  release(id: string): Promise<void>;
}

/** The `EffectQuota` of the quotas, or of the `QUOTAS` binding of a container. */
export function quotaHolder(source: Quotas | Container): EffectQuota {
  const quotas = source instanceof Quotas ? source : source.get(QUOTAS);
  return {
    reserve: (items, owner) => quotas.reserve(items, owner),
    commit: (id) => quotas.commit(id),
    release: (id) => quotas.release(id),
  };
}

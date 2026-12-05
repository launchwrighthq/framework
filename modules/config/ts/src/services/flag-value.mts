// The stored value of a feature flag, the stable bucket of a subject, and the rule that turns a
// value and an actor into on or off. Python has the same rule in `services/flags.py`.
import { z } from '@launchwrighthq/kernel';
import { hashBucket } from './bucket.mts';

/** The number of buckets. A percent `p` turns on the buckets below `p * 100`. */
export const FLAG_BUCKETS = 10_000;

/** A share of the tenants or the users, by the stable bucket of their id. `percent` is 0 to 100. */
export const percentRolloutSchema = z.strictObject({
  by: z.enum(['tenant', 'user']),
  percent: z.number().min(0).max(100),
});

/** Only the listed ids. An id matches the user id or the tenant id of the actor. */
export const allowRolloutSchema = z.strictObject({
  allow: z.array(z.string().min(1)).max(10_000),
});

export const flagRolloutSchema = z.union([percentRolloutSchema, allowRolloutSchema]);

/**
 * The value of a flag key. `enabled` false: off for every actor. `enabled` true and no rollout: on
 * for every actor. `enabled` true with a rollout: on for the actors that the rollout selects.
 */
export const flagValueSchema = z.strictObject({
  enabled: z.boolean(),
  rollout: flagRolloutSchema.optional(),
});

export type FlagRollout = z.infer<typeof flagRolloutSchema>;
export type FlagValue = z.infer<typeof flagValueSchema>;

/** Who asks. The kernel `Actor` fits. */
export interface FlagActor {
  userId?: string | null | undefined;
  tenantId?: string | null | undefined;
}

/**
 * The stable bucket of `subjectId` for flag `key`: the first 4 bytes of sha256(`key:subjectId`)
 * (UTF-8) as an unsigned big-endian integer, mod 10000. The same subject always gets the same bucket.
 */
export function flagBucket(key: string, subjectId: string): number {
  return hashBucket(`${key}:${subjectId}`, FLAG_BUCKETS);
}

/** True when `value` turns flag `key` on for `actor`. A percent rollout without its subject id is off. */
export function flagOn(key: string, value: FlagValue, actor: FlagActor): boolean {
  if (!value.enabled) return false;
  const rollout = value.rollout;
  if (!rollout) return true;
  if ('allow' in rollout) {
    return [actor.userId, actor.tenantId].some((id) => typeof id === 'string' && id !== '' && rollout.allow.includes(id));
  }
  const subject = rollout.by === 'user' ? actor.userId : actor.tenantId;
  if (typeof subject !== 'string' || subject === '') return false;
  return flagBucket(key, subject) < rollout.percent * 100;
}

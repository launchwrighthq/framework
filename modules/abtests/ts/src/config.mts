import { z } from '@launchwrighthq/kernel';

/**
 * Config section `abtests`.
 * - `secret`: the key of the group proofs. At least 32 characters. Keep it in the secret store.
 * - `proofTtlMs`: how long a proof of the launch answer holds (default 7 days).
 * - `surfaces`: the surfaces that an event may name, for example `web`, `miniapp`, `pwa`.
 * - `keepDays`: rows older than this go in job `abtests.prune` (default 180).
 * - `pruneCron`: with the `queue` module, the cron of job `abtests.prune`. Null: not scheduled.
 */
export const abtestsConfig = z.strictObject({
  secret: z.string().min(32),
  proofTtlMs: z.number().int().min(60_000).default(7 * 86_400_000),
  surfaces: z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/)).min(1).default(['web']),
  keepDays: z.number().int().min(1).default(180),
  pruneCron: z.string().min(1).nullable().default('41 3 * * *'),
});
export type AbtestsConfig = z.infer<typeof abtestsConfig>;

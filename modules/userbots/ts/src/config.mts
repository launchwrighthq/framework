import { z } from '@launchwrighthq/kernel';

/** The longest gap between two calls of one account, in seconds. A call waits for the gap under its lease. */
export const GAP_MAX = 600;

/**
 * Config section `userbots`.
 * - `apps`: the Telegram apps by name, from `telegramApps(process.env)`. A new account gets a random one.
 * - `lookupsPerDay`, `callsPerDay`, `gapSeconds`: the limits of an account with no limit of its own.
 *   Each call stretches the gap by a random factor from 1 to 2.
 * - `firstDayShare`: the part of both daily limits in the first 24 hours of an account.
 * - `leaseSeconds`: how long one call may hold an account after its last gap. Then it stops with
 *   `userbots.lease.over`.
 * - `restMinutes`: the rest after a flood error that names no wait.
 * - `proxy`: `off` connects direct. `optional` and `required` take an exit of the proxy task
 *   `telegram`, and `required` refuses an account with no exit.
 * - `allow`: more request classes for `run`, such as `messages.GetReplies`.
 */
export const userbotsConfig = z.strictObject({
  apps: z.record(z.string().regex(/^app\d+$/), z.strictObject({ apiId: z.number().int().positive(), apiHash: z.string().min(1) })).default({}),
  lookupsPerDay: z.number().int().min(0).default(150),
  callsPerDay: z.number().int().min(0).default(400),
  gapSeconds: z.number().int().min(0).max(GAP_MAX).default(20),
  firstDayShare: z.number().min(0).max(1).default(0.25),
  leaseSeconds: z.number().int().min(60).default(600),
  restMinutes: z.number().positive().default(60),
  proxy: z.enum(['off', 'optional', 'required']).default('off'),
  allow: z.array(z.string().regex(/^[a-z]+\.[A-Z][A-Za-z0-9]*$/, 'A request class looks like messages.GetReplies')).default([]),
});
export type UserbotsConfig = z.infer<typeof userbotsConfig>;

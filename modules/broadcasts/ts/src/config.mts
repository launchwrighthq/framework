import type { Handler } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';

const handler = z.custom<Handler>(
  (v) => typeof v === 'function' || (typeof v === 'object' && v !== null && typeof (v as { handle?: unknown }).handle === 'function'),
  { message: 'must be a handler function or an object with a handle() function' },
);

/**
 * Config section `broadcasts`.
 * - `channels`: the notify channels that a campaign may use. Each needs a notify driver.
 * - `pageSize`: the people per audience page; one job writes one page.
 * - `pageLeadMs`: the next page job runs this long before the last row of the page is due.
 * - `staleMs`: job `broadcasts.resume` queues a lost page job or a lost row again after this long.
 * - `cron`: the schedule of jobs `broadcasts.start` and `broadcasts.resume`.
 * - `conversion`: the event that counts as a conversion of a campaign row (`notify.convert`).
 * - `routes`: move the prefix, turn off routes, replace handlers by route id.
 */
export const broadcastsConfig = z.strictObject({
  channels: z.array(z.string().min(1)).min(1).default(['in-app']),
  pageSize: z.number().int().min(1).max(10_000).default(500),
  pageLeadMs: z.number().int().min(0).default(2000),
  staleMs: z.number().int().min(1000).default(600_000),
  cron: z.string().min(1).default('* * * * *'),
  conversion: z.strictObject({ event: z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/), withinHours: z.number().positive().default(24) }).optional(),
  routes: z
    .strictObject({
      prefix: z.string().optional(),
      disable: z.array(z.string()).default([]),
      replace: z.record(z.string(), handler).default({}),
    })
    .default({ disable: [], replace: {} }),
});
export type BroadcastsConfig = z.infer<typeof broadcastsConfig>;

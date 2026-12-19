// Online users (presence) of the `analytics` module.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { ANALYTICS } from '@launchwrighthq/analytics';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { onlineFigures, windowMinutes } from '../services/online.mts';

export const presenceSchema = z.object({
  count: z.number().int(),
  rows: z.array(z.object({ actorId: z.string(), meta: z.record(z.string(), z.unknown()), lastBeatAt: z.string(), expiresAt: z.string() })),
  /** Distinct users with a beat in the last 30 minutes, or online now. */
  last30: z.number().int(),
  /** Distinct users with a beat in the last 5 minutes, or online now. */
  last5: z.number().int(),
  /** 30 entries, oldest first. The last one is the minute in progress. */
  minutes: z.array(z.object({ at: z.string(), users: z.number().int() })),
});
export type PresenceView = z.infer<typeof presenceSchema>;

export const onlineUsers = endpoint({
  summary: 'List the users online in the tenant, with the users of each minute of the last 30 minutes',
  tags: ['console'],
  output: presenceSchema,
  permission: 'console.analytics.read',
  async handle({ ctx }) {
    const tenantId = rbacActor(ctx).tenantId;
    const presence = ctx.get(ANALYTICS).presence;
    const now = ctx.get(CLOCK).now();
    const [rows, slots] = await Promise.all([presence.online(tenantId), presence.slots(tenantId, new Date(windowMinutes(now)[0] as number))]);
    return {
      count: rows.length,
      rows: rows.map((r) => ({ actorId: r.actorId, meta: r.meta, lastBeatAt: r.lastBeatAt.toISOString(), expiresAt: r.expiresAt.toISOString() })),
      ...onlineFigures(slots, rows.map((r) => r.actorId), now),
    };
  },
});

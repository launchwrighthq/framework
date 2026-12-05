// Online users (presence) of the `analytics` module.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { ANALYTICS } from '@launchwrighthq/analytics';
import { z } from '@launchwrighthq/kernel';

export const presenceSchema = z.object({
  count: z.number().int(),
  rows: z.array(z.object({ actorId: z.string(), meta: z.record(z.string(), z.unknown()), lastBeatAt: z.string(), expiresAt: z.string() })),
});
export type PresenceView = z.infer<typeof presenceSchema>;

export const onlineUsers = endpoint({
  summary: 'List the users online in the tenant',
  tags: ['console'],
  output: presenceSchema,
  permission: 'console.analytics.read',
  async handle({ ctx }) {
    const rows = await ctx.get(ANALYTICS).presence.online(rbacActor(ctx).tenantId);
    return {
      count: rows.length,
      rows: rows.map((r) => ({ actorId: r.actorId, meta: r.meta, lastBeatAt: r.lastBeatAt.toISOString(), expiresAt: r.expiresAt.toISOString() })),
    };
  },
});

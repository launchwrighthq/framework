// The twin route of the Realtime page and the realtime widgets: `GET /realtime?bot` gives the users
// of the partner online now, per minute, by country, by source and the content they are on. The
// bot filter of the Overview narrows it to the users of every link of one bot.
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { type PartnerOrg, partnerRow } from '../partner/services/kind.mts';
import { partnerBots } from '../schema.mts';
import { PARTNER_BOT_LINKS } from '../services/bots-setup.mts';
import { partnerError } from '../services/errors.mts';
import { PARTNER_REALTIME } from '../services/realtime-provider.mts';

const twin = twinEndpoints<PartnerOrg>();

const count = z.number().int().min(0);
const sourceRows = z.array(z.object({ key: z.string(), label: z.string(), users: count }));

export const realtimeSchema = z.object({
  available: z.boolean(),
  at: z.string(),
  now: count,
  last30: count,
  minutes: z.array(z.object({ at: z.string(), users: count })),
  countries: z.array(z.object({ country: z.string().nullable(), users: count })),
  sources: z.object({ kind: sourceRows, channel: sourceRows, link: sourceRows, campaign: sourceRows }),
  content: z.array(z.object({ kind: z.string(), kindLabel: z.string(), key: z.string(), title: z.string(), art: z.string().nullable(), count })),
});
export type RealtimeWire = z.infer<typeof realtimeSchema>;

export const getRealtime = twin({
  id: 'realtime.get',
  summary: 'The users of the partner online now, per minute, by country, by source and the content they are on',
  input: z.object({ bot: z.uuid().optional() }),
  output: realtimeSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    if (input.bot === undefined) return ctx.get(PARTNER_REALTIME).figures(partner, null);
    const [bot] = await ctx
      .get(DB)
      .select({ id: partnerBots.id })
      .from(partnerBots)
      .where(and(eq(partnerBots.partnerId, partner.id), eq(partnerBots.id, input.bot)));
    if (bot === undefined) throw partnerError(404, 'partners.bot.unknown', `No bot ${input.bot}.`, { bot: input.bot });
    return ctx.get(PARTNER_REALTIME).figures(partner, await ctx.get(PARTNER_BOT_LINKS).linkIdsOf(partner.id, bot.id));
  },
});

/** Mounts the realtime route: it needs `overview.read`, the operator `partners.read`. */
export function mountRealtimeTwins(t: TwinBuilder): void {
  t.mountTwin('/realtime', getRealtime, { leaf: 'overview.read', operator: 'partners.read' });
}

// The wire shapes of the Broadcasts page: a broadcast with its campaign and its figures, the
// composer options, the preview and the templates.
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { PARTNER_BROADCAST_STATES, type PartnerBroadcastRow, type PartnerRow } from '../schema.mts';
import { type BroadcastQuota } from '../services/broadcast-requests.mts';
import { draftSchema } from '../services/broadcasts-rules.mts';
import { PARTNER_BROADCAST_REQUESTS, PARTNER_BROADCASTS } from '../services/broadcasts-setup.mts';

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());
const int = z.number().int();

/** A stored draft on the wire. The button holds a destination or an address; the input checks it, so the answer does not. */
const draftView = draftSchema.extend({ button: z.object({ label: z.string(), destination: z.string().optional(), url: z.string().optional() }).optional() });

const figures = z.object({ recipients: int, unreached: int, sent: int, failed: int, pending: int, cancelled: int, opened: int, converted: int });

export const broadcastSchema = z.object({
  id: z.string(),
  state: z.enum(PARTNER_BROADCAST_STATES),
  draft: draftView,
  reach: int.nullable(),
  reason: z.string().nullable(),
  requestId: z.string().nullable(),
  /** The campaign of `broadcasts`: `draft` until the approval, then its send. */
  send: z.object({ state: z.string(), sendAt: z.string().nullable(), startedAt: z.string().nullable(), finishedAt: z.string().nullable(), lastError: z.string().nullable() }),
  /** The figures of a campaign that sends or sent; null before. */
  stats: figures.nullable(),
  createdAt: z.string(),
  requestedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
});
export type BroadcastView = z.infer<typeof broadcastSchema>;

export const quotaSchema = z.object({ perDay: int, used: int });

export const broadcastListSchema = z.object({ rows: z.array(broadcastSchema), total: int, enabled: z.boolean(), quota: quotaSchema });

const named = z.object({ name: z.string(), label: z.string() });

export const optionsSchema = z.object({
  channels: z.array(z.string()),
  criteria: z.array(z.object({ key: z.string(), label: z.string(), schema: z.unknown() })),
  tokens: z.array(z.object({ key: z.string(), label: z.string(), example: z.string() })),
  destinations: z.array(named),
  art: z.array(named.extend({ keyed: z.boolean() })),
  offers: z.array(named.extend({ fields: z.unknown() })),
  bots: z.array(z.object({ id: z.string(), name: z.string(), username: z.string().nullable() })),
  links: z.array(z.object({ id: z.string(), code: int, name: z.string() })),
  quota: quotaSchema,
  translate: z.boolean(),
  /** True when the app keeps uploads: the composer offers "Upload a picture". */
  upload: z.boolean(),
});

const previewMessage = z.object({ title: z.string().optional(), text: z.string(), image: z.string().optional(), button: z.object({ label: z.string(), url: z.string() }).optional() });

export const previewSchema = z.object({ channel: z.string(), fallback: z.string(), messages: z.record(z.string(), previewMessage), count: int });

export const templateSchema = z.object({ id: z.string(), name: z.string(), draft: draftView, createdAt: z.string() });

/** The view of a broadcast: the row, its campaign and, once it sends, its figures. */
export async function broadcastFor(ctx: RequestContext, row: PartnerBroadcastRow): Promise<BroadcastView> {
  const campaigns = ctx.get(PARTNER_BROADCASTS).ports().campaigns;
  const campaign = await campaigns.get(row.tenantId, row.campaignId);
  const sending = campaign.startedAt !== null;
  const stats = sending ? await campaigns.stats(row.tenantId, row.campaignId) : null;
  return {
    id: row.id,
    state: row.state as BroadcastView['state'],
    draft: draftSchema.parse(row.draft),
    reach: row.reach,
    reason: row.reason,
    requestId: row.requestId,
    send: { state: campaign.state, sendAt: iso(campaign.sendAt), startedAt: iso(campaign.startedAt), finishedAt: iso(campaign.finishedAt), lastError: campaign.lastError },
    stats: stats === null ? null : { recipients: stats.recipients, unreached: stats.unreached, ...stats.totals },
    createdAt: row.createdAt.toISOString(),
    requestedAt: iso(row.requestedAt),
    decidedAt: iso(row.decidedAt),
  };
}

/** The cap of the partner and its requests today. */
export const quotaOf = (ctx: RequestContext, partner: PartnerRow): Promise<BroadcastQuota> => ctx.get(PARTNER_BROADCAST_REQUESTS).quota(partner);

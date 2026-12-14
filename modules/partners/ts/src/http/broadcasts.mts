// The twin routes of the Broadcasts page: the log of the broadcasts with their figures, one
// broadcast, the draft writes, the request and its withdrawal. One handler serves the member at
// `/v1/partner-console/broadcasts` and the operator at `/v1/console/partners/:slug/broadcasts`; the
// operator reads and never writes for the partner.
import { twinEndpoints } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { type PartnerOrg, partnerRow, type PartnerScope, scopeActor } from '../partner/services/kind.mts';
import { PARTNER_BROADCAST_STATES, type PartnerBroadcastState } from '../schema.mts';
import { draftSchema } from '../services/broadcasts-rules.mts';
import { PARTNER_BROADCAST_REQUESTS, PARTNER_BROADCASTS } from '../services/broadcasts-setup.mts';
import { partnerError } from '../services/errors.mts';
import { broadcastFor, broadcastListSchema, broadcastSchema, quotaOf } from './broadcasts-schema.mts';

const twin = twinEndpoints<PartnerOrg>();

/** An operator reads the broadcasts of a partner and never writes them. */
export function partnerOnly(scope: PartnerScope): void {
  if (scope.operatorView) throw partnerError(403, 'partners.twin.read_only', 'An operator cannot write the broadcasts of a partner.');
}

const byId = z.object({ id: z.uuid() });

/** The view of one broadcast of the partner of the scope. */
async function viewOf(ctx: RequestContext, scope: PartnerScope, id: string) {
  const row = await ctx.get(PARTNER_BROADCASTS).get(scope.org, id);
  return broadcastFor(ctx, row);
}

export const listBroadcasts = twin({
  id: 'broadcasts.list',
  summary: 'List the broadcasts of the partner, newest first, with the figures of each send and the daily cap',
  input: z.object({ state: z.enum(PARTNER_BROADCAST_STATES).optional(), page: z.number().int().min(1).default(1), pageSize: z.number().int().min(1).max(100).default(25) }),
  output: broadcastListSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const states: PartnerBroadcastState[] | undefined = input.state === undefined ? undefined : [input.state];
    const page = await ctx.get(PARTNER_BROADCASTS).list(partner, { ...(states !== undefined ? { states } : {}), page: input.page, pageSize: input.pageSize });
    const rows = await Promise.all(page.rows.map((r) => broadcastFor(ctx, r)));
    return { rows, total: page.total, enabled: partner.broadcastsEnabled, quota: await quotaOf(ctx, partner) };
  },
});

export const getBroadcast = twin({
  id: 'broadcasts.get',
  summary: 'One broadcast: its draft, its request and the figures of its send',
  input: byId,
  output: broadcastSchema,
  handle: ({ ctx, scope, input }) => viewOf(ctx, scope, input.id),
});

export const createBroadcast = twin({
  id: 'broadcasts.create',
  method: 'POST',
  summary: 'Make a draft broadcast to users of the partner',
  description: 'The audience stays inside the users who came through the links of the partner. `links` narrows it to some links, `bot` to the readers of one bot of the partner, which then sends it.',
  input: draftSchema,
  output: broadcastSchema,
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    const row = await ctx.get(PARTNER_BROADCASTS).create(await partnerRow(ctx, scope), input, scopeActor(scope));
    return broadcastFor(ctx, row);
  },
});

export const updateBroadcast = twin({
  id: 'broadcasts.update',
  method: 'PATCH',
  summary: 'Replace the draft of a broadcast; a rejected one becomes a draft again',
  input: draftSchema.extend({ id: z.uuid() }),
  output: broadcastSchema,
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    const { id, ...draft } = input;
    const row = await ctx.get(PARTNER_BROADCASTS).update(await partnerRow(ctx, scope), id, draft, scopeActor(scope));
    return broadcastFor(ctx, row);
  },
});

export const requestBroadcast = twin({
  id: 'broadcasts.request',
  method: 'POST',
  summary: 'Ask an operator to send a draft broadcast',
  description: 'The request counts against the cap of the partner per UTC day. The approval sends the broadcast at its time, or at once.',
  input: byId,
  output: broadcastSchema,
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    await ctx.get(PARTNER_BROADCAST_REQUESTS).request(await partnerRow(ctx, scope), input.id, scopeActor(scope));
    return viewOf(ctx, scope, input.id);
  },
});

export const cancelBroadcast = twin({
  id: 'broadcasts.cancel',
  method: 'POST',
  summary: 'Withdraw the open request of a broadcast; it becomes a draft again',
  input: byId,
  output: broadcastSchema,
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    await ctx.get(PARTNER_BROADCAST_REQUESTS).cancel(await partnerRow(ctx, scope), input.id, scopeActor(scope));
    return viewOf(ctx, scope, input.id);
  },
});

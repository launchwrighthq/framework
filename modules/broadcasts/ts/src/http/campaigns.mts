// The campaign endpoints. The same endpoints serve the API routes under `/v1/broadcasts` (session
// or API key, the leaves as scopes) and the console under `/v1/console/broadcasts`. Every call works in the tenant of the caller.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { CAMPAIGN_STATES, type CampaignRow } from '../schema.mts';
import { audienceSchema } from '../services/audience.mts';
import { CAMPAIGN_PAGE, type CampaignStats } from '../services/campaigns.mts';
import { wordsSchema } from '../services/words.mts';
import { BROADCASTS } from '../tokens.mts';

const id = z.object({ id: z.uuid() });
const channels = z.array(z.string().min(1)).min(1);
/** The planned send time of a draft. Null clears it. */
const sendAt = z.iso.datetime({ offset: true }).nullable().optional();
const planned = (at: string | null | undefined): { sendAt?: Date | null } => (at === undefined ? {} : { sendAt: at === null ? null : new Date(at) });

export const campaignSchema = z.object({
  id: z.string(),
  name: z.string(),
  state: z.enum(CAMPAIGN_STATES),
  channels: z.array(z.string()),
  audience: audienceSchema,
  words: wordsSchema,
  abtest: z.string().nullable(),
  groupWords: z.record(z.string(), wordsSchema).nullable(),
  sendAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  pausedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  recipientCount: z.number().int(),
  queuedCount: z.number().int(),
  createdAt: z.string(),
});
export type CampaignView = z.infer<typeof campaignSchema>;

const figures = { sent: z.number().int(), failed: z.number().int(), pending: z.number().int(), cancelled: z.number().int(), opened: z.number().int(), converted: z.number().int() };

export const statsSchema = z.object({
  state: z.enum(CAMPAIGN_STATES),
  recipients: z.number().int(),
  unreached: z.number().int(),
  totals: z.object(figures),
  groups: z.array(z.object({ group: z.string().nullable(), recipients: z.number().int(), unreached: z.number().int(), ...figures })),
  channels: z.array(z.object({ channel: z.string(), ...figures })),
});
export type StatsView = z.infer<typeof statsSchema>;

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

/** The wire form of a campaign row. */
export function campaignView(r: CampaignRow): CampaignView {
  return {
    id: r.id,
    name: r.name,
    state: r.state as CampaignView['state'],
    channels: r.channels,
    audience: r.audience,
    words: r.words,
    abtest: r.abtest,
    groupWords: r.groupWords,
    sendAt: iso(r.sendAt),
    startedAt: iso(r.startedAt),
    pausedAt: iso(r.pausedAt),
    finishedAt: iso(r.finishedAt),
    recipientCount: r.recipientCount,
    queuedCount: r.queuedCount,
    createdAt: r.createdAt.toISOString(),
  };
}

const ERRORS = {
  unknown: { status: 404, code: 'broadcasts.campaign.unknown', description: 'No campaign of the tenant has this id.' },
  state: { status: 409, code: 'broadcasts.campaign.state', description: 'The state of the campaign does not allow the action.' },
  input: { status: 400, code: 'broadcasts.audience.invalid', description: 'A criterion value, a channel or an A/B test is not valid.' },
};

export const listCampaigns = endpoint({
  summary: 'List the campaigns of the tenant, newest first',
  tags: ['broadcasts'],
  input: z.object({
    state: z.enum(CAMPAIGN_STATES).optional(),
    ...pageInput(CAMPAIGN_PAGE).shape,
    /** @deprecated Use `page` and `pageSize`. Accepted for one release. */
    limit: z.number().int().min(1).max(CAMPAIGN_PAGE.max).optional(),
    /** @deprecated Use `page` and `pageSize`. Accepted for one release. */
    offset: z.number().int().min(0).optional(),
  }),
  output: z.object({ rows: z.array(campaignSchema), total: z.number().int() }),
  permission: 'broadcasts.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const page = await ctx.get(BROADCASTS).list(tenantId, {
      ...(input.state !== undefined ? { state: input.state } : {}),
      page: input.page,
      pageSize: input.pageSize,
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.offset !== undefined ? { offset: input.offset } : {}),
    });
    return { rows: page.rows.map(campaignView), total: page.total };
  },
});

export const createCampaign = endpoint({
  summary: 'Create a draft campaign',
  tags: ['broadcasts'],
  input: z.object({
    name: z.string().min(1).max(200),
    channels,
    audience: audienceSchema.default({ criteria: {} }),
    words: wordsSchema,
    abtest: z.string().min(1).nullable().optional(),
    groupWords: z.record(z.string(), wordsSchema).nullable().optional(),
    sendAt,
  }),
  output: campaignSchema,
  permission: 'broadcasts.write',
  status: 201,
  audit: true,
  errors: [ERRORS.input],
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const { sendAt: at, ...fields } = input;
    const row = await ctx.get(BROADCASTS).create(actor.tenantId, { ...fields, abtest: input.abtest ?? null, groupWords: input.groupWords ?? null, createdBy: actor.userId, ...planned(at) });
    return campaignView(row);
  },
});

export const getCampaign = endpoint({
  summary: 'Read one campaign',
  tags: ['broadcasts'],
  input: id,
  output: campaignSchema,
  permission: 'broadcasts.read',
  errors: [ERRORS.unknown],
  async handle({ input, ctx }) {
    return campaignView(await ctx.get(BROADCASTS).get(rbacActor(ctx).tenantId, input.id));
  },
});

export const updateCampaign = endpoint({
  summary: 'Change a draft or a scheduled campaign',
  description: 'A scheduled campaign moves back to draft. `sendAt` is the planned time of a draft and starts nothing.',
  tags: ['broadcasts'],
  input: z.object({
    id: z.uuid(),
    name: z.string().min(1).max(200).optional(),
    channels: channels.optional(),
    audience: audienceSchema.optional(),
    words: wordsSchema.optional(),
    abtest: z.string().min(1).nullable().optional(),
    groupWords: z.record(z.string(), wordsSchema).nullable().optional(),
    sendAt,
  }),
  output: campaignSchema,
  permission: 'broadcasts.write',
  audit: true,
  errors: [ERRORS.unknown, ERRORS.state, ERRORS.input],
  async handle({ input, ctx }) {
    const { id: campaignId, sendAt: at, ...patch } = input;
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    return campaignView(await ctx.get(BROADCASTS).update(rbacActor(ctx).tenantId, campaignId, { ...clean, ...planned(at) }));
  },
});

export const deleteCampaign = endpoint({
  summary: 'Delete a draft or a cancelled campaign',
  tags: ['broadcasts'],
  input: id,
  output: z.object({ deleted: z.literal(true) }),
  permission: 'broadcasts.write',
  audit: true,
  errors: [ERRORS.unknown, ERRORS.state],
  async handle({ input, ctx }) {
    await ctx.get(BROADCASTS).remove(rbacActor(ctx).tenantId, input.id);
    return { deleted: true as const };
  },
});

export const sendCampaign = endpoint({
  summary: 'Send a campaign now, or at a later time',
  description: 'With `at` in the future the campaign is scheduled. Without it the first page goes out now.',
  tags: ['broadcasts'],
  input: z.object({ id: z.uuid(), at: z.iso.datetime({ offset: true }).optional() }),
  output: campaignSchema,
  permission: 'broadcasts.send',
  audit: true,
  errors: [ERRORS.unknown, ERRORS.state],
  async handle({ input, ctx }) {
    const row = await ctx.get(BROADCASTS).send(rbacActor(ctx).tenantId, input.id, input.at === undefined ? {} : { at: new Date(input.at) });
    return campaignView(row);
  },
});

/** One state action: pause, resume or cancel. */
function stateAction(verb: 'pause' | 'resume' | 'cancel', summary: string) {
  return endpoint({
    summary,
    tags: ['broadcasts'],
    input: id,
    output: campaignSchema,
    permission: 'broadcasts.send',
    audit: true,
    errors: [ERRORS.unknown, ERRORS.state],
    async handle({ input, ctx }) {
      return campaignView(await ctx.get(BROADCASTS)[verb](rbacActor(ctx).tenantId, input.id));
    },
  });
}

export const pauseCampaign = stateAction('pause', 'Pause a sending campaign');
export const resumeCampaign = stateAction('resume', 'Resume a paused campaign');
export const cancelCampaign = stateAction('cancel', 'Cancel a campaign for good');

export const campaignStats = endpoint({
  summary: 'Read the sent, failed, opened and converted counts of a campaign',
  tags: ['broadcasts'],
  input: id,
  output: statsSchema,
  permission: 'broadcasts.read',
  errors: [ERRORS.unknown],
  async handle({ input, ctx }): Promise<CampaignStats> {
    return ctx.get(BROADCASTS).stats(rbacActor(ctx).tenantId, input.id);
  },
});

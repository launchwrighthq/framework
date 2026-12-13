// The console endpoints of the Audience page, except the two search console cards. Each one needs
// `audience.read` and takes `tenant=`; each answer comes from the shared answer cache.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { ACQUISITION_BYS, ACQUISITION_MODES } from '../services/acquisition-figures.mts';
import { GEO_METRICS } from '../services/geo-figures.mts';
import { type AudienceRange, RANGES } from '../services/ranges.mts';
import { requestTenants } from '../services/tenant-scope.mts';
import { AUDIENCE, AUDIENCE_MODULES } from '../tokens.mts';

const tenant = z.uuid().optional();
const range = z.enum(RANGES).default('30d');
const figureRow = z.object({ key: z.string(), value: z.number(), share: z.number() });

/** The range of the query, refused with 400 `audience.range.off` when `audience.ranges` leaves it out. */
function rangeOf(ctx: RequestContext, value: AudienceRange): AudienceRange {
  if (!ctx.get(AUDIENCE).deps.config.ranges.includes(value)) {
    throw new HttpError(400, 'audience.range.off', `Range "${value}" is not in audience.ranges.`, { context: { range: value } });
  }
  return value;
}

export const optionsSchema = z.object({ ranges: z.array(z.enum(RANGES)), defaultRange: z.enum(RANGES) });

/** `GET /v1/console/audience/options`: the ranges of config `audience.ranges` and the range each card starts on. */
export const getOptions = endpoint({
  summary: 'Read the ranges of the Audience cards',
  tags: ['console'],
  output: optionsSchema,
  permission: 'audience.read',
  handle({ ctx }) {
    return ctx.get(AUDIENCE).options();
  },
});

export const acquisitionSchema = z.object({
  by: z.enum(ACQUISITION_BYS),
  mode: z.enum(ACQUISITION_MODES),
  grain: z.enum(['hour', 'day']),
  from: z.string(),
  to: z.string(),
  total: z.number(),
  rows: z.array(figureRow),
  buckets: z.array(z.object({ at: z.string(), values: z.record(z.string(), z.number()) })),
});

/** `GET /v1/console/audience/acquisition`: users by engine, social network, source or channel, New or Active, per hour or day. */
export const getAcquisition = endpoint({
  summary: 'Read the users by acquisition',
  tags: ['console'],
  input: z.object({ range, by: z.enum(ACQUISITION_BYS).default('source'), mode: z.enum(ACQUISITION_MODES).default('new'), tenant }),
  output: acquisitionSchema,
  permission: 'audience.read',
  async handle({ input, ctx }) {
    const tenants = await requestTenants(ctx, input.tenant);
    return ctx.get(AUDIENCE).acquisition({ range: rangeOf(ctx, input.range), by: input.by, mode: input.mode, tenants });
  },
});

export const geoSchema = z.object({
  metric: z.enum(GEO_METRICS),
  currency: z.string().nullable(),
  currencies: z.array(z.string()),
  total: z.number(),
  rows: z.array(figureRow),
});

/**
 * `GET /v1/console/audience/geo`: users by the country of their first device. `paying` and
 * `revenue` answer 404 `audience.card.off` without `payments`, and 403 `audience.payments.denied`
 * without `payments.read`.
 */
export const getGeo = endpoint({
  summary: 'Read the users by country',
  tags: ['console'],
  input: z.object({ range, metric: z.enum(GEO_METRICS).default('new'), currency: z.string().regex(/^[A-Z]{3}$/).optional(), tenant }),
  output: geoSchema,
  permission: 'audience.read',
  async handle({ input, ctx }) {
    if (input.metric !== 'new') {
      if (!ctx.get(AUDIENCE_MODULES).payments) throw new HttpError(404, 'audience.card.off', 'The payments module is off, so the audience has no paying figures.');
      if (!(await ctx.get(RBAC).can(rbacActor(ctx), 'payments.read'))) throw new HttpError(403, 'audience.payments.denied', 'Paying and Net revenue need payments.read.');
    }
    const tenants = await requestTenants(ctx, input.tenant);
    return ctx.get(AUDIENCE).geo({ range: rangeOf(ctx, input.range), metric: input.metric, tenants, ...(input.currency === undefined ? {} : { currency: input.currency }) });
  },
});

export const devicesSchema = z.object({
  computedAt: z.string(),
  groups: z.array(z.object({ group: z.enum(['telegram', 'pwa', 'web']), total: z.number(), rows: z.array(z.object({ os: z.string(), users: z.number() })) })),
});

/** `GET /v1/console/audience/devices`: distinct users seen in the range per surface group and OS. */
export const getDevices = endpoint({
  summary: 'Read the users by device',
  tags: ['console'],
  input: z.object({ range, tenant }),
  output: devicesSchema,
  permission: 'audience.read',
  async handle({ input, ctx }) {
    const tenants = await requestTenants(ctx, input.tenant);
    return ctx.get(AUDIENCE).devices({ range: rangeOf(ctx, input.range), tenants });
  },
});

export const reachSchema = z.object({
  computedAt: z.string(),
  /** A channel of a module that is off is absent. */
  channels: z.object({ telegram: z.number().optional(), webpush: z.number().optional(), email: z.number().optional(), 'all-off': z.number().optional() }),
  telegram: z.object({ started: z.number(), allowed: z.number(), none: z.number() }).nullable(),
  prompt: z.object({ asked: z.number(), granted: z.number(), denied: z.number() }).nullable(),
});

/** `GET /v1/console/audience/reach`: the users each channel reaches now, the Telegram states and the push prompt outcomes. */
export const getReach = endpoint({
  summary: 'Read the notification reach',
  tags: ['console'],
  input: z.object({ tenant }),
  output: reachSchema,
  permission: 'audience.read',
  async handle({ input, ctx }) {
    return ctx.get(AUDIENCE).reach({ tenants: await requestTenants(ctx, input.tenant) });
  },
});

export const languagesSchema = z.object({
  computedAt: z.string(),
  columns: z.array(z.object({ key: z.string(), label: z.string(), total: z.number(), chosenBy: z.number(), rows: z.array(figureRow) })),
});

/** `GET /v1/console/audience/languages`: the Interface column and each product language column. */
export const getLanguages = endpoint({
  summary: 'Read the users by language',
  tags: ['console'],
  input: z.object({ tenant }),
  output: languagesSchema,
  permission: 'audience.read',
  async handle({ input, ctx }) {
    return ctx.get(AUDIENCE).languages({ tenants: await requestTenants(ctx, input.tenant) });
  },
});

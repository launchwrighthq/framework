// The console endpoints of the two search console cards. Each one needs `audience.read`, takes
// `tenant=`, and comes from the shared answer cache.
import { endpoint } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { SEO_PAGE_MAX, SEO_RANGES, type SeoRange } from '../services/seo-figures.mts';
import { requestTenants } from '../services/tenant-scope.mts';
import { AUDIENCE, SEO } from '../tokens.mts';

const input = z.object({
  range: z.enum(SEO_RANGES).default('30d'),
  /** A search console driver name, or `all`. */
  engine: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).default('all'),
  tenant: z.uuid().optional(),
  ...pageInput({ max: SEO_PAGE_MAX }).shape,
});

const figures = { clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() };
const view = { range: z.enum(SEO_RANGES), engine: z.string(), engines: z.array(z.string()), page: z.number().int(), pageSize: z.number().int(), total: z.number().int() };

export const seoQueriesSchema = z.object({
  ...view,
  rows: z.array(z.object({ query: z.string(), ...figures })),
  rowClicks: z.number(),
  totalClicks: z.number(),
  anonymizedClicks: z.number(),
});

export const seoPagesSchema = z.object({
  ...view,
  group: z.enum(['page', 'entity']),
  label: z.string().nullable(),
  rows: z.array(z.object({ key: z.string(), title: z.string().nullable(), href: z.string().nullable(), ...figures })),
  otherClicks: z.number(),
});

/** The range of the query, refused with 400 `audience.range.off` when `audience.ranges` leaves it out. */
function rangeOf(ctx: RequestContext, value: SeoRange): SeoRange {
  if (!ctx.get(AUDIENCE).deps.config.ranges.includes(value)) {
    throw new HttpError(400, 'audience.range.off', `Range "${value}" is not in audience.ranges.`, { context: { range: value } });
  }
  return value;
}

async function requestOf(ctx: RequestContext, i: z.infer<typeof input>) {
  return { range: rangeOf(ctx, i.range), engine: i.engine, tenants: await requestTenants(ctx, i.tenant), page: i.page, pageSize: i.pageSize };
}

/** `GET /v1/console/audience/seo/queries`: the top search queries by clicks, a page of them, and the anonymized clicks. */
export const getSeoQueries = endpoint({
  summary: 'Read the search queries',
  tags: ['console'],
  input,
  output: seoQueriesSchema,
  permission: 'audience.read',
  async handle({ input: i, ctx }) {
    return ctx.get(SEO).queries(await requestOf(ctx, i));
  },
});

/** `GET /v1/console/audience/seo/pages`: the top landing pages by clicks, or the top entities of `audience.pageEntity`. */
export const getSeoPages = endpoint({
  summary: 'Read the search landing pages',
  tags: ['console'],
  input,
  output: seoPagesSchema,
  permission: 'audience.read',
  async handle({ input: i, ctx }) {
    return ctx.get(SEO).pages(await requestOf(ctx, i));
  },
});

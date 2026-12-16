// The twin routes of the Landings tab and of the landing part of a landing link: the gallery, one
// landing with its preview links, publish and "make public", retire, the creatives zip, the
// placement of a link (variants, weights, doors, language, offer delay) and its funnel per variant,
// and the generations of a landing for its sheet.
import { AUTH } from '@launchwrighthq/auth';
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { type RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { granterOf, type PartnerOrg, partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import { DB } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { LANDING_DOORS, landingBuilds, type LandingPlacementRow, type LinkRow, type PartnerRow } from '../schema.mts';
import { BUILDER_MODEL } from '../services/builder-ports.mts';
import { partnerError } from '../services/errors.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { signPreview } from '../services/landing-page-token.mts';
import { GALLERY_MAX, type LandingCard, LANDING_PILLS } from '../services/landings-gallery.mts';
import { LANDING_EVENTS, LANDING_FILES, LANDING_GALLERY, PARTNER_LANDINGS, PARTNER_PLACEMENTS } from '../services/landings-provider.mts';
import { creativesZip } from '../services/landings-zip.mts';
import type { PlacementInput } from '../services/placements.mts';
import { PARTNER_LINKS } from '../services/registries-tokens.mts';
import { domainsOf } from './links.mts';

const twin = twinEndpoints<PartnerOrg>();

/** The path of a landing page in the app: `<origin>/l/<slug>`. */
export const LANDING_PAGE_PATH = '/l';

const cardSchema = z.object({
  id: z.string(),
  subject: z.object({ kind: z.string(), key: z.string(), title: z.string(), art: z.string().nullable() }),
  template: z.string(),
  pill: z.enum(LANDING_PILLS),
  owner: z.enum(['own', 'house', 'partner']),
  public: z.boolean(),
  generation: z.number().int(),
  liveGeneration: z.number().int().nullable(),
  variants: z.array(z.string()),
  reason: z.string().nullable(),
  askedFor: z.string().nullable(),
  usedBy: z.array(z.object({ linkId: z.string(), code: z.number().int(), name: z.string() })),
  createdAt: z.string(),
});

const previewSchema = z.object({ generation: z.number().int(), variant: z.string(), url: z.string().nullable(), expiresAt: z.string() });

const placementSchema = z.object({
  slug: z.string(),
  /** The address of the page, or null when the app has no web origin. */
  address: z.string().nullable(),
  door: z.enum(LANDING_DOORS),
  secondaryDoor: z.enum(LANDING_DOORS).nullable(),
  opensIn: z.enum(['same', 'new']),
  offerDelayS: z.number().int(),
  offerHours: z.number().int().nullable(),
  language: z.string().nullable(),
  status: z.enum(['live', 'paused']),
  variants: z.array(z.object({ landingId: z.string(), variant: z.string(), weight: z.number().int() })),
});

const idInput = z.object({ id: z.uuid() });

const PLACEMENT_FIELDS = ['door', 'secondaryDoor', 'opensIn', 'offerDelayS', 'offerHours', 'language', 'status', 'variants'] as const satisfies ReadonlyArray<keyof PlacementInput>;

/** The web origin of the app, or null. */
const originOf = (ctx: RequestContext): string | null => ctx.get(AUTH).config.baseUrl?.replace(/\/+$/, '') ?? null;

function placementView(ctx: RequestContext, p: LandingPlacementRow, variants: Array<{ landingId: string; variant: string; weight: number }>, host: string | null): z.input<typeof placementSchema> {
  const origin = host === null ? originOf(ctx) : `https://${host}`;
  return {
    slug: p.slug,
    address: origin === null ? null : `${origin}${LANDING_PAGE_PATH}/${p.slug}`,
    door: p.door as z.infer<typeof placementSchema>['door'],
    secondaryDoor: p.secondaryDoor as z.infer<typeof placementSchema>['secondaryDoor'],
    opensIn: p.opensIn === 'new' ? 'new' : 'same',
    offerDelayS: p.offerDelayS,
    offerHours: p.offerHours,
    language: p.language,
    status: p.status === 'paused' ? 'paused' : 'live',
    variants,
  };
}

/** The hostname of the domain of a link, or null for the address of the app. */
const hostOf = async (ctx: RequestContext, link: LinkRow): Promise<string | null> => (await domainsOf(ctx, [link])).get(link.id)?.hostname ?? null;

/** A preview link per live variant of the live generation, and per variant of the generation in work. */
function previewsOf(ctx: RequestContext, card: LandingCard, draftVariants: readonly string[]): Array<z.input<typeof previewSchema>> {
  const origin = originOf(ctx);
  const key = ctx.get(AUTH).config.secret;
  const now = ctx.get(CLOCK).now();
  const one = (generation: number, variant: string) => {
    const signed = signPreview(key, { landingId: card.id, generation, variant }, now);
    return { generation, variant, url: origin === null ? null : `${origin}${LANDING_PAGE_PATH}/preview?t=${signed.token}`, expiresAt: signed.expiresAt.toISOString() };
  };
  const live = card.liveGeneration === null ? [] : card.variants.map((v) => one(card.liveGeneration as number, v));
  const draft = card.owner === 'own' && card.generation !== card.liveGeneration ? draftVariants.map((v) => one(card.generation, v)) : [];
  return [...live, ...draft];
}

const linkOf = async (ctx: RequestContext, scope: PartnerScope, id: string): Promise<{ partner: PartnerRow; link: LinkRow }> => {
  const partner = await partnerRow(ctx, scope);
  return { partner, link: await ctx.get(PARTNER_LINKS).get(partner, id) };
};

export const listLandings = twin({
  id: 'landings.list',
  summary: 'The landings gallery: the landings of the partner and every public landing',
  input: z.object({
    q: z.string().trim().max(100).optional(),
    pill: z.enum(LANDING_PILLS).optional(),
    template: z.string().max(40).optional(),
    owner: z.enum(['own', 'public']).optional(),
  }),
  output: z.object({ rows: z.array(cardSchema), max: z.number().int(), canBuild: z.boolean() }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const rows = await ctx.get(LANDING_GALLERY).cards(partner, input);
    return { rows, max: GALLERY_MAX, canBuild: partner.landingBuilder && ctx.container.has(BUILDER_MODEL) };
  },
});

export const offeredLandings = twin({
  id: 'landings.offered',
  summary: 'The public landings that any partner may show on a link',
  output: z.object({ rows: z.array(cardSchema) }),
  async handle({ ctx, scope }) {
    return { rows: await ctx.get(LANDING_GALLERY).offered(await partnerRow(ctx, scope)) };
  },
});

export const getLanding = twin({
  id: 'landings.get',
  summary: 'One landing with its generations and a preview link per variant',
  input: idInput,
  output: cardSchema.extend({ previews: z.array(previewSchema) }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const card = await ctx.get(LANDING_GALLERY).card(partner, input.id);
    const row = await ctx.get(PARTNER_LANDINGS).get(partner.tenantId, input.id);
    const service = ctx.get(PARTNER_LANDINGS);
    const page = row.page === null ? null : service.templateOf(row).page.safeParse(row.page);
    const draft = page?.success === true ? service.templateOf(row).variants(page.data).map((v) => v.id) : [];
    return { ...card, previews: previewsOf(ctx, card, draft) };
  },
});

const generationSchema = z.object({
  generation: z.number().int(),
  /** `live`: the links show it; `draft`: in work; `replaced`: an older generation. */
  state: z.enum(['live', 'draft', 'replaced']),
  /** The build of the generation, for Continue. Null for a landing of another owner or one made without the builder. */
  buildId: z.string().nullable(),
  step: z.string().nullable(),
  createdAt: z.string().nullable(),
});

export const landingGenerations = twin({
  id: 'landings.generations',
  summary: 'The generations of one landing, newest first, with the build of each own generation',
  input: idInput,
  output: z.object({ rows: z.array(generationSchema) }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const card = await ctx.get(LANDING_GALLERY).card(partner, input.id);
    const own = card.owner === 'own';
    const builds = own ? await ctx.get(DB).select().from(landingBuilds).where(eq(landingBuilds.landingId, card.id)) : [];
    const numbers = own ? [card.generation, card.liveGeneration, ...builds.map((b) => b.generation)] : [card.liveGeneration];
    const rows = [...new Set(numbers.filter((g): g is number => g !== null))]
      .sort((a, b) => b - a)
      .map((generation): z.infer<typeof generationSchema> => {
        const build = builds.find((b) => b.generation === generation);
        const state = generation === card.liveGeneration ? 'live' : generation > (card.liveGeneration ?? 0) ? 'draft' : 'replaced';
        return { generation, state, buildId: build?.id ?? null, step: build?.state === 'draft' ? build.step : null, createdAt: build?.createdAt.toISOString() ?? null };
      });
    return { rows };
  },
});

export const publishLanding = twin({
  id: 'landings.publish',
  method: 'POST',
  summary: 'Publish the generation in work: a private landing goes live at once, a public one waits for review',
  input: idInput.extend({ public: z.boolean().default(false) }),
  output: cardSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const own = await ctx.get(PARTNER_LANDINGS).get(partner.tenantId, input.id);
    if (own.partnerId !== partner.id) throw partnerError(404, 'partners.landing.unknown', 'No such landing.', { landing: input.id });
    await ctx.get(PARTNER_LANDINGS).publish(partner.tenantId, own.id, input.public ? 'public' : 'private', granterOf(scope).actor);
    return await ctx.get(LANDING_GALLERY).card(partner, own.id);
  },
});

export const retireLanding = twin({
  id: 'landings.retire',
  method: 'POST',
  summary: 'Retire a landing of the partner that no live link shows',
  input: idInput,
  output: z.object({ id: z.string() }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const own = await ctx.get(PARTNER_LANDINGS).get(partner.tenantId, input.id);
    if (own.partnerId !== partner.id) throw partnerError(404, 'partners.landing.unknown', 'No such landing.', { landing: input.id });
    const placements = ctx.get(PARTNER_PLACEMENTS);
    await ctx.get(PARTNER_LANDINGS).retire(partner.tenantId, own.id, (tx, id) => placements.inUse(tx, id), granterOf(scope).actor);
    return { id: own.id };
  },
});

export const landingCreatives = twin({
  id: 'landings.creatives',
  summary: 'The creatives of a landing as one zip file',
  input: idInput,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const row = await ctx.get(PARTNER_LANDINGS).ofPartner(partner.tenantId, partner.id, input.id);
    const zip = ctx.container.has(LANDING_FILES) ? await creativesZip(ctx.get(PARTNER_LANDINGS), row, ctx.get(LANDING_FILES)) : null;
    if (zip === null) throw partnerError(404, 'partners.landing.no_creatives', 'This landing has no creatives.', { landing: row.id });
    return new Response(zip.bytes, { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${zip.name}"` } });
  },
});

export const getLinkLanding = twin({
  id: 'links.landing.get',
  summary: 'The landing of a landing link: its address, doors, offer delay, language and variants',
  input: idInput,
  output: z.object({ placement: placementSchema.nullable() }),
  async handle({ ctx, scope, input }) {
    const { link } = await linkOf(ctx, scope, input.id);
    const found = await ctx.get(PARTNER_PLACEMENTS).ofLink(link.id);
    return { placement: found === null ? null : placementView(ctx, found.placement, found.variants, await hostOf(ctx, link)) };
  },
});

export const saveLinkLanding = twin({
  id: 'links.landing.save',
  method: 'PUT',
  summary: 'Set the landing of a landing link: the variants and their weights, which add up to 100, the doors, the offer delay and the language',
  input: idInput.extend({
    door: z.enum(LANDING_DOORS).optional(),
    secondaryDoor: z.enum(LANDING_DOORS).nullable().optional(),
    opensIn: z.enum(['same', 'new']).optional(),
    offerDelayS: z.number().int().optional(),
    offerHours: z.number().int().nullable().optional(),
    language: z.string().max(10).nullable().optional(),
    status: z.enum(['live', 'paused']).optional(),
    variants: z
      .array(z.object({ landingId: z.uuid(), variant: z.string().regex(/^[a-z]$/), weight: z.number().int() }))
      .max(8)
      .optional(),
  }),
  output: z.object({ placement: placementSchema }),
  async handle({ ctx, scope, input }) {
    const { partner, link } = await linkOf(ctx, scope, input.id);
    const patch: PlacementInput = {};
    for (const k of PLACEMENT_FIELDS) if (input[k] !== undefined) Object.assign(patch, { [k]: input[k] });
    const service = ctx.get(PARTNER_PLACEMENTS);
    await service.save(partner, link, patch, granterOf(scope).actor);
    const found = await service.ofLink(link.id);
    if (found === null) throw partnerError(500, 'partners.placement.lost', 'The placement was not written.', { link: link.id });
    return { placement: placementView(ctx, found.placement, found.variants, await hostOf(ctx, link)) };
  },
});

export const linkLandingFunnel = twin({
  id: 'links.landing.funnel',
  summary: 'The landing section of the link page: the page funnel per variant in a range',
  input: idInput.extend({ range: rangeField }),
  output: z.object({ rows: z.array(z.object({ landingId: z.string(), variant: z.string(), steps: z.record(z.string(), z.number().int()), registered: z.number().int(), paid: z.number().int() })) }),
  async handle({ ctx, scope, input }) {
    const { link } = await linkOf(ctx, scope, input.id);
    return { rows: await ctx.get(LANDING_EVENTS).funnel(link.id, rangeWindow(input.range, ctx.get(CLOCK).date())) };
  },
});

/**
 * Mounts the landing routes. A read needs `links.read` (operator `partners.read`); a placement write
 * `links.write` (operator `partners.write`); a publish or a retire `landings.write` (operator
 * `landings.write`).
 */
export function mountLandingTwins(t: TwinBuilder): void {
  const read = { leaf: 'links.read', operator: 'partners.read' };
  const linkWrite = { leaf: 'links.write', operator: 'partners.write' };
  const write = { leaf: 'landings.write', operator: 'landings.write' };
  t.mountTwin('/landings', listLandings, read);
  t.mountTwin('/landings/offered', offeredLandings, read);
  t.mountTwin('/landings/:id', getLanding, read);
  t.mountTwin('/landings/:id/generations', landingGenerations, read);
  t.mountTwin('/landings/:id/creatives', landingCreatives, read);
  t.mountTwin('/landings/:id/publish', publishLanding, write);
  t.mountTwin('/landings/:id/retire', retireLanding, write);
  t.mountTwin('/links/:id/landing', getLinkLanding, read);
  t.mountTwin('/links/:id/landing', saveLinkLanding, linkWrite);
  t.mountTwin('/links/:id/landing/funnel', linkLandingFunnel, read);
}

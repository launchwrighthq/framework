// The operator endpoints of the Terms tab: the terms in force, their versions and the rails, a
// change of the model, the share, the CPA rule, the days, the hold, the minimum, the goal prices,
// the campaigns and broadcasts switches with the daily cap of broadcasts, the offers switch with its
// caps, and the fact kinds that the integrations of the partner may send. The wallet
// has its own endpoint, under `partners.settlement`. The landing access (the doors of the landing
// links and the templates of the builder) rides on the same card.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { CPA_RULES, LANDING_DOORS, type PartnerRow, PAYOUT_MODELS } from '../schema.mts';
import { BROADCASTS_PER_DAY_MAX, setBroadcastTerms } from '../services/broadcasts-terms.mts';
import { partnerError } from '../services/errors.mts';
import { goalNumberOf } from '../services/facts-kinds.mts';
import { landingAccessOf, setLandingAccess } from '../services/landing-access.mts';
import { OFFERS_LIFETIME_MAX, OFFERS_PER_DAY_MAX, offerTermsOf, setOfferTerms } from '../services/offers-terms.mts';
import { LANDING_TEMPLATES } from '../services/templates.mts';
import { FACT_KINDS, PARTNER_OFFERS } from '../services/registries-tokens.mts';
import { PARTNER_KIND } from '../services/partners.mts';
import { PARTNER_RAILS, PARTNER_TERMS } from '../services/payouts-setup.mts';
import type { PartnerTerms, TermsVersion } from '../services/terms.mts';
import { PARTNERS } from '../tokens.mts';

/** The versions that the card lists. */
const VERSIONS_SHOWN = 20;

export const termsSchema = z.object({
  model: z.enum(PAYOUT_MODELS),
  shareBp: z.number().int(),
  cpaRule: z.enum(CPA_RULES),
  payoutDays: z.number().int(),
  cpaHoldDays: z.number().int(),
  minRequestMinor: z.number().int().nullable(),
  currency: z.string(),
  goalPrices: z.record(z.string(), z.number().int()),
  rail: z.string().nullable(),
  address: z.string().nullable(),
});

export const termsVersionSchema = termsSchema.extend({ id: z.string(), effectiveFrom: z.string(), actorId: z.string(), reason: z.string().nullable() });

export const termsCardSchema = z.object({
  terms: termsSchema,
  versions: z.array(termsVersionSchema),
  rails: z.array(z.object({ name: z.string(), label: z.string(), asset: z.string().nullable() })),
  /** The fact kinds of the app, goals left out, and those that the partner may send: null for every kind. */
  factKinds: z.object({ kinds: z.array(z.object({ name: z.string(), label: z.string() })), allowed: z.array(z.string()).nullable() }),
  /** The feature switches that the Terms tab sets: `campaigns` holds the Campaigns pages and the spend, `broadcasts` the Broadcasts pages. */
  switches: z.object({ campaigns: z.boolean(), broadcasts: z.boolean() }),
  /** The broadcast requests of the partner per UTC day. Null: the default of config `partners.broadcasts.perDay`. */
  broadcastsPerDay: z.number().int().nullable(),
  /** The offers switch and caps of the partner (null: no cap), with the offers given ever and in the last 24 hours. */
  offers: z.object({ on: z.boolean(), lifetime: z.number().int().nullable(), perDay: z.number().int().nullable(), given: z.object({ lifetime: z.number().int(), lastDay: z.number().int() }) }),
  /** The doors of the landing links and the builder templates of the partner (null: every template), with the choices of the app. */
  landing: z
    .object({
      doors: z.array(z.enum(LANDING_DOORS)),
      templates: z.array(z.string()).nullable(),
      choices: z.object({ doors: z.array(z.enum(LANDING_DOORS)), templates: z.array(z.object({ name: z.string(), label: z.string() })) }),
    })
    .optional(),
});
export type TermsCardView = z.infer<typeof termsCardSchema>;

const versionView = (v: TermsVersion): z.infer<typeof termsVersionSchema> => ({ ...termsView(v), id: v.id, effectiveFrom: v.effectiveFrom.toISOString(), actorId: v.actorId, reason: v.reason });

const termsView = (t: PartnerTerms): z.infer<typeof termsSchema> => ({
  model: t.model,
  shareBp: t.shareBp,
  cpaRule: t.cpaRule,
  payoutDays: t.payoutDays,
  cpaHoldDays: t.cpaHoldDays,
  minRequestMinor: t.minRequestMinor,
  currency: t.currency,
  goalPrices: t.goalPrices,
  rail: t.rail,
  address: t.address,
});

export async function partnerOf(ctx: RequestContext, slug: string): Promise<PartnerRow> {
  return ctx.get(PARTNERS).require(rbacActor(ctx).tenantId, slug);
}

/** The fact kinds of the app that the terms name: every registered kind that is not a goal. */
const termKinds = (ctx: RequestContext): Array<{ name: string; label: string }> =>
  ctx
    .get(FACT_KINDS)
    .list()
    .filter((k) => goalNumberOf(k.name) === null)
    .map((k) => ({ name: k.name, label: k.label }));

/** The card of a partner, read after a write so it shows the new version. */
export async function termsCard(ctx: RequestContext, slug: string): Promise<TermsCardView> {
  const p = await partnerOf(ctx, slug);
  const terms = ctx.get(PARTNER_TERMS);
  const [current, versions, access, given] = await Promise.all([terms.current(p), terms.history(p.id, VERSIONS_SHOWN), landingAccessOf(ctx.get(DB), p.id), ctx.get(PARTNER_OFFERS).given(p.id)]);
  return {
    terms: termsView(current),
    versions: versions.map(versionView),
    rails: ctx
      .get(PARTNER_RAILS)
      .list()
      .map((r) => ({ name: r.name, label: r.label, asset: r.asset })),
    factKinds: { kinds: termKinds(ctx), allowed: p.factKinds },
    switches: { campaigns: p.campaignsEnabled, broadcasts: p.broadcastsEnabled },
    broadcastsPerDay: p.broadcastsPerDay,
    offers: { ...offerTermsOf(p), given },
    landing: { ...access, choices: { doors: [...LANDING_DOORS], templates: templateChoices(ctx) } },
  };
}

/** The landing templates of the app, empty without the landings part. */
function templateChoices(ctx: RequestContext): Array<{ name: string; label: string }> {
  if (!ctx.container.has(LANDING_TEMPLATES)) return [];
  return ctx
    .get(LANDING_TEMPLATES)
    .list()
    .map((t) => ({ name: t.name, label: t.label }));
}

const slugInput = z.object({ slug: z.string().min(1).max(64) });

export const getTerms = endpoint({
  summary: 'The payout terms of a partner, their versions and the rails',
  tags: ['console'],
  input: slugInput,
  output: termsCardSchema,
  permission: 'partners.read',
  handle: ({ input, ctx }) => termsCard(ctx, input.slug),
});

export const putTerms = endpoint({
  summary: 'Change the payout terms of a partner from now on',
  tags: ['console'],
  input: slugInput.extend({
    model: z.enum(PAYOUT_MODELS).optional(),
    shareBp: z.number().int().optional(),
    cpaRule: z.enum(CPA_RULES).optional(),
    payoutDays: z.number().int().optional(),
    cpaHoldDays: z.number().int().optional(),
    minRequestMinor: z.number().int().nullable().optional(),
    currency: z.string().length(3).optional(),
    /** The price in minor units by goal number; 0 takes the price away. */
    goalPrices: z.record(z.string(), z.number().int()).optional(),
    /** The campaigns switch: the Campaigns pages, the campaign routes and the spend of the partner. */
    campaigns: z.boolean().optional(),
    /** The broadcasts switch: the Broadcasts pages and routes of the partner. Off stops a send at its next page. */
    broadcasts: z.boolean().optional(),
    /** The broadcast requests per UTC day; null gives the default back, 0 stops requests. */
    broadcastsPerDay: z.number().int().min(0).max(BROADCASTS_PER_DAY_MAX).nullable().optional(),
    /** The offers switch: off, the links of the partner give no offer. */
    offers: z.boolean().optional(),
    /** The most offers that the links of the partner give, ever and in any 24 hours; null takes the cap away. */
    offersMax: z.number().int().min(1).max(OFFERS_LIFETIME_MAX).nullable().optional(),
    offersPerDay: z.number().int().min(1).max(OFFERS_PER_DAY_MAX).nullable().optional(),
    /** The doors that the landing links of the partner may open: 1 to 3 of `web`, `pwa`, `telegram`. */
    landingDoors: z.array(z.enum(LANDING_DOORS)).min(1).max(3).optional(),
    /** The templates that the builder of the partner may take; null gives every template back. */
    landingTemplates: z.array(z.string().min(1).max(40)).max(50).nullable().optional(),
    reason: z.string().trim().max(500).optional(),
  }),
  output: termsCardSchema,
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const { slug, reason, campaigns, broadcasts, broadcastsPerDay, offers, offersMax, offersPerDay, landingDoors, landingTemplates, ...fields } = input;
    const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const partner = await partnerOf(ctx, slug);
    const why = reason ? { reason } : {};
    if (Object.keys(patch).length > 0) await ctx.get(PARTNER_TERMS).set(partner, patch, rbacActor(ctx), why);
    if (campaigns !== undefined) await ctx.get(PARTNER_TERMS).setCampaigns(partner, { on: campaigns, ...why }, rbacActor(ctx));
    if (broadcasts !== undefined || broadcastsPerDay !== undefined) {
      const stamp = (id: string) => stampTwinScope(ctx.get(CACHE), PARTNER_KIND, id, ctx.get(CLOCK).now());
      const patch = { ...(broadcasts !== undefined ? { on: broadcasts } : {}), ...(broadcastsPerDay !== undefined ? { perDay: broadcastsPerDay } : {}), ...why };
      await setBroadcastTerms(ctx.get(DB), { audit: () => ctx.get(AUDIT), stamp }, partner, patch, rbacActor(ctx));
    }
    if (offers !== undefined || offersMax !== undefined || offersPerDay !== undefined) {
      const stamp = (id: string) => stampTwinScope(ctx.get(CACHE), PARTNER_KIND, id, ctx.get(CLOCK).now());
      const change = { ...(offers !== undefined ? { on: offers } : {}), ...(offersMax !== undefined ? { lifetime: offersMax } : {}), ...(offersPerDay !== undefined ? { perDay: offersPerDay } : {}), ...why };
      await setOfferTerms(ctx.get(DB), { audit: () => ctx.get(AUDIT), stamp }, partner, change, rbacActor(ctx));
    }
    if (landingDoors !== undefined || landingTemplates !== undefined) {
      const change = { ...(landingDoors !== undefined ? { doors: landingDoors } : {}), ...(landingTemplates !== undefined ? { templates: landingTemplates } : {}), ...why };
      const clock = ctx.get(CLOCK);
      const changed = await setLandingAccess(ctx.get(DB), ctx.get(AUDIT), partner, change, templateChoices(ctx).map((t) => t.name), rbacActor(ctx), clock.date());
      if (changed) await stampTwinScope(ctx.get(CACHE), PARTNER_KIND, partner.id, clock.now());
    }
    return termsCard(ctx, slug);
  },
});

export const putFactKinds = endpoint({
  summary: 'Set the fact kinds that the integrations of a partner may send',
  tags: ['console'],
  input: slugInput.extend({
    /** The names of the fact kinds, goals left out. Null allows every kind, also a kind that the app adds later. */
    kinds: z.array(z.string().min(1).max(64)).max(100).nullable(),
    reason: z.string().trim().max(500).optional(),
  }),
  output: termsCardSchema,
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const known = new Set(termKinds(ctx).map((k) => k.name));
    const unknown = input.kinds?.find((k) => !known.has(k));
    if (unknown !== undefined) throw partnerError(400, 'partners.terms.invalid', `No fact kind ${unknown}. A goal needs no fact kind.`, { field: 'factKinds', value: unknown });
    await ctx.get(PARTNER_TERMS).setFactKinds(await partnerOf(ctx, input.slug), input.kinds, rbacActor(ctx), input.reason ? { reason: input.reason } : {});
    return termsCard(ctx, input.slug);
  },
});

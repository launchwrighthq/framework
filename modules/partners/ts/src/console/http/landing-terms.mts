// The Landings card of the operator Terms tab: `GET` and `PUT /partners/:slug/landing-terms`. The
// answer says whether the builder can run at all: with no model bound it cannot, whatever the switch.
import { AUDIT } from '@launchwrighthq/audit';
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { partnerOf } from '../../http/terms.mts';
import { BUILDER_MODEL } from '../../services/builder-ports.mts';
import { PARTNER_KIND } from '../../services/partners.mts';
import { GENERATIONS_MAX, landingTermsOf, setLandingTerms } from '../services/landing-terms.mts';

export const landingTermsSchema = z.object({
  builder: z.boolean(),
  generationsPerDay: z.number().int().nullable(),
  /** False when no model is bound: the builder stays off and partners pick from the gallery. */
  model: z.boolean(),
});
export type LandingTermsView = z.infer<typeof landingTermsSchema>;

const slugInput = z.object({ slug: z.string().min(1).max(64) });

async function view(ctx: RequestContext, slug: string): Promise<LandingTermsView> {
  return { ...landingTermsOf(await partnerOf(ctx, slug)), model: ctx.container.has(BUILDER_MODEL) };
}

export const getLandingTerms = endpoint({
  summary: 'The landing builder switch and the generations per day of a partner',
  tags: ['console'],
  input: slugInput,
  output: landingTermsSchema,
  permission: 'partners.read',
  handle: ({ input, ctx }) => view(ctx, input.slug),
});

export const putLandingTerms = endpoint({
  summary: 'Turn the landing builder of a partner on or off, and set its generations per day',
  tags: ['console'],
  input: slugInput.extend({
    builder: z.boolean().optional(),
    /** Null: the default of the project. 0 stops new generations. */
    generationsPerDay: z.number().int().min(0).max(GENERATIONS_MAX).nullable().optional(),
    reason: z.string().trim().max(500).optional(),
  }),
  output: landingTermsSchema,
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const p = await partnerOf(ctx, input.slug);
    const change = { ...(input.builder !== undefined ? { builder: input.builder } : {}), ...(input.generationsPerDay !== undefined ? { generationsPerDay: input.generationsPerDay } : {}), ...(input.reason ? { reason: input.reason } : {}) };
    const clock = ctx.get(CLOCK);
    if (await setLandingTerms(ctx.get(DB), ctx.get(AUDIT), p, change, rbacActor(ctx), clock.date())) await stampTwinScope(ctx.get(CACHE), PARTNER_KIND, p.id, clock.now());
    return view(ctx, input.slug);
  },
});

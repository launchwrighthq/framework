// The `partners.landing` kind of the request queue. The operator leaf and the partner leaf are both
// `landings.write`; the subject is the landing, so one request is open per landing. An approval
// makes the landing public or publishes its generation, a refusal keeps the live generation (or
// rejects a landing that never served), and a withdraw makes the generation a draft again.
import { z } from '@launchwrighthq/kernel';
import { LANDING_ASKS } from '../schema.mts';
import { LANDING_KIND, type LandingRequestPayload, type LandingService } from './landings.mts';
import type { KindContext, PartnerRequestKind } from './requests.mts';

export const landingPayload = z.object({
  tenantId: z.string(),
  landingId: z.string(),
  partnerId: z.string(),
  ask: z.enum(LANDING_ASKS),
  generation: z.number().int().min(1),
});

/** What the review sheet of a landing request shows. */
export interface LandingReview {
  landingId: string;
  ask: LandingRequestPayload['ask'];
  generation: number;
  template: string;
  subject: { kind: string; key: string };
  liveGeneration: number | null;
  public: boolean;
}

export function landingKind(service: () => LandingService): PartnerRequestKind<LandingRequestPayload> {
  return Object.freeze({
    kind: LANDING_KIND,
    schema: landingPayload,
    permission: 'landings.write',
    orgLeaf: 'landings.write',
    org: (p: LandingRequestPayload) => p.partnerId,
    subject: (p: LandingRequestPayload) => p.landingId,
    async apply(p: LandingRequestPayload, ctx: KindContext) {
      await service().approve(ctx.db, p, ctx.request.id, ctx.actor);
    },
    async reject(p: LandingRequestPayload, ctx: KindContext) {
      await service().reject(ctx.db, p, ctx.request.id, ctx.request.reason, ctx.actor);
    },
    async withdraw(p: LandingRequestPayload, ctx: KindContext) {
      await service().withdraw(ctx.db, p, ctx.request.id, ctx.actor);
    },
    async load(p: LandingRequestPayload, ctx: Omit<KindContext, 'actor'>): Promise<LandingReview> {
      const row = await service().get(p.tenantId, p.landingId, ctx.db);
      return { landingId: row.id, ask: p.ask, generation: p.generation, template: row.template, subject: row.subject, liveGeneration: row.liveGeneration, public: row.public };
    },
  });
}

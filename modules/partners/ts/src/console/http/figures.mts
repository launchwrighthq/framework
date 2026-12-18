// The stat strip of the operator Partners page: `GET /v1/console/partners-figures`, the program in
// the last 30 days against the 30 days before, and the partners that are active now.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { activePartners, programFigures } from '../services/figures.mts';
import { moneySchema } from './summary.mts';

const periodSchema = z.object({ partners: z.number().int(), claims: z.number().int(), confirmed: z.number().int(), earned: moneySchema });

export const figuresSchema = z.object({ days: z.number().int(), active: z.number().int(), current: periodSchema, prior: periodSchema });
export type PartnerFiguresView = z.infer<typeof figuresSchema>;

const DAYS = 30;
const DAY_MS = 86_400_000;

export const partnersFigures = endpoint({
  summary: 'The partner program in the last 30 days and in the 30 days before: new partners, claims, confirmed claims and earned',
  tags: ['console'],
  output: figuresSchema,
  permission: 'partners.read',
  async handle({ ctx }) {
    const db = ctx.get(DB);
    const tenantId = rbacActor(ctx).tenantId;
    const now = ctx.get(CLOCK).date();
    const start = new Date(now.getTime() - DAYS * DAY_MS);
    const [active, current, prior] = await Promise.all([
      activePartners(db, tenantId),
      programFigures(db, tenantId, { from: start, to: now }),
      programFigures(db, tenantId, { from: new Date(start.getTime() - DAYS * DAY_MS), to: start }),
    ]);
    return { days: DAYS, active, current, prior };
  },
});

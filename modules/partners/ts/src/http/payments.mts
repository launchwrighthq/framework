// The twin route of the Payments page: the tiles of a range and one page of the payments of the
// users of the partner. The member route answers only while the payments switch of the partner is on.
import type { TwinBuilder } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { partnerRow } from '../partner/services/kind.mts';
import type { PartnerPaymentRow } from '../services/facts-payments.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { figureTwin, payments } from '../services/figure-marks.mts';
import { PARTNER_PAYMENTS } from '../services/registries-tokens.mts';

const twin = figureTwin;

export const paymentRowSchema = z.object({
  paymentId: z.string(),
  paidAt: z.string(),
  userId: z.string(),
  name: z.string().nullable(),
  linkId: z.string().nullable(),
  linkCode: z.number().int().nullable(),
  label: z.string(),
  driver: z.string().nullable(),
  amountMinor: payments(z.number().int()),
  currency: z.string(),
  daysAfterJoin: z.number().int().nullable(),
});

export const paymentTilesSchema = z.object({
  payments: payments(z.number().int()),
  payingUsers: payments(z.number().int()),
  renewals: payments(z.number().int()),
  amountMinor: payments(z.number().int()),
  refundedMinor: payments(z.number().int()),
  currency: z.string(),
});

const rowView = (p: PartnerPaymentRow): z.infer<typeof paymentRowSchema> => ({ ...p, paidAt: p.paidAt.toISOString() });

export const listPayments = twin({
  id: 'payments.list',
  summary: 'The payment tiles of a range and one page of payments, the newest first',
  input: z.object({ range: rangeField, linkId: z.uuid().optional(), ...pageInput().shape }),
  output: z.object({ tiles: paymentTilesSchema, rows: z.array(paymentRowSchema), total: z.number().int() }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const window = rangeWindow(input.range, ctx.get(CLOCK).date());
    const link = input.linkId !== undefined ? { linkId: input.linkId } : {};
    const service = ctx.get(PARTNER_PAYMENTS);
    const [tiles, page] = await Promise.all([service.tiles(partner, { window, ...link }), service.list(partner, { window, ...link, page: input.page, pageSize: input.pageSize })]);
    return { tiles, rows: page.rows.map(rowView), total: page.total };
  },
});

/** Mounts the payment route: `payments.read` and the `payments` switch, the operator `partners.read`. */
export function mountPaymentTwins(t: TwinBuilder): void {
  t.mountTwin('/payments', listPayments, { leaf: 'payments.read', operator: 'partners.read', feature: 'payments' });
}

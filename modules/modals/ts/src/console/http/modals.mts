// The console endpoints of `modals`.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { HttpError } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { MODAL_OUTCOMES, MODAL_SURFACES } from '../../core/services/wire.mts';
import { MODAL_EVENTS } from '../../tokens.mts';

export const modalTotalsSchema = z.object({
  modal: z.string(),
  shown: z.number().int(),
  primary: z.number().int(),
  secondary: z.number().int(),
  close: z.number().int(),
  left: z.number().int(),
  replaced: z.number().int(),
  none: z.number().int(),
});
export type ModalTotalsView = z.infer<typeof modalTotalsSchema>;

export const userModalSchema = z.object({
  showId: z.string(),
  at: z.string(),
  modal: z.string(),
  abtest: z.string().nullable(),
  variant: z.string().nullable(),
  outcome: z.enum(MODAL_OUTCOMES).nullable(),
  surface: z.enum(MODAL_SURFACES),
  closedAt: z.string().nullable(),
});
export type UserModalView = z.infer<typeof userModalSchema>;

/** The span of a read: `from` (default all time) up to `to` (default now), both ISO times. */
const span = z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() });

/** `GET /modals?from&to`: each modal over the span with Shown and the count of each outcome. */
export const listModals = endpoint({
  summary: 'Count the shows of each modal and their outcomes over a time span',
  tags: ['console'],
  input: span,
  output: z.object({ rows: z.array(modalTotalsSchema) }),
  permission: 'modals.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const to = input.to === undefined ? ctx.get(CLOCK).date() : new Date(input.to);
    const from = input.from === undefined ? null : new Date(input.from);
    if (from !== null && from.getTime() >= to.getTime()) throw new HttpError(400, 'modals.span.invalid', 'from must be before to');
    return { rows: await ctx.get(MODAL_EVENTS).totals(tenantId, { from, to }) };
  },
});

/** `GET /users/:id/modals`: the last 20 modals that one user saw, newest first. */
export const listUserModals = endpoint({
  summary: 'List the last 20 modals that a user saw',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ rows: z.array(userModalSchema) }),
  permission: 'modals.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const rows = await ctx.get(MODAL_EVENTS).ofUser(tenantId, input.id);
    return { rows: rows.map((r) => ({ ...r, at: r.at.toISOString(), closedAt: r.closedAt === null ? null : r.closedAt.toISOString() })) };
  },
});

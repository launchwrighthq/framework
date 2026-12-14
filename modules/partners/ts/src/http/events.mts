// The twin routes of the Events page: the facts of the partner with the filters range, kinds, link,
// user and click id, and the kinds that the filter offers.
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import type { PartnerOrg } from '../partner/services/kind.mts';
import type { FactRow } from '../schema.mts';
import { clickIdOf } from '../services/facts.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { FACT_KINDS, PARTNER_FACTS, PARTNER_GOALS } from '../services/registries-tokens.mts';
import { PARTNERS } from '../tokens.mts';

const twin = twinEndpoints<PartnerOrg>();

export const factSchema = z.object({
  id: z.string(),
  kind: z.string(),
  userId: z.string().nullable(),
  name: z.string().nullable(),
  clickId: z.string().nullable(),
  linkId: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type FactView = z.infer<typeof factSchema>;

export const factView = (f: FactRow, names: ReadonlyMap<string, { name: string | null }>): FactView => ({
  id: f.id,
  kind: f.kind,
  userId: f.userId,
  name: f.userId === null ? null : (names.get(f.userId)?.name ?? null),
  clickId: clickIdOf(f),
  linkId: f.linkId,
  payload: f.payload,
  createdAt: f.createdAt.toISOString(),
});

export const listEvents = twin({
  id: 'events.list',
  summary: 'List the facts of the partner, the newest first',
  input: z.object({
    range: rangeField,
    /** Kinds, comma separated. */
    kinds: z.string().max(400).optional(),
    linkId: z.uuid().optional(),
    userId: z.uuid().optional(),
    clickId: z.string().trim().min(1).max(1024).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(factSchema), total: z.number().int() }),
  async handle({ ctx, scope, input }) {
    const kinds = (input.kinds ?? '').split(',').map((k) => k.trim()).filter((k) => k !== '');
    const out = await ctx.get(PARTNER_FACTS).page(scope.org.id, {
      window: rangeWindow(input.range, ctx.get(CLOCK).date()),
      kinds,
      ...(input.linkId !== undefined ? { linkId: input.linkId } : {}),
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      ...(input.clickId !== undefined ? { clickId: input.clickId } : {}),
      page: input.page,
      pageSize: input.pageSize,
    });
    const names = await ctx.get(PARTNERS).people(scope.org.tenantId, [...new Set(out.rows.flatMap((f) => (f.userId === null ? [] : [f.userId])))]);
    return { rows: out.rows.map((f) => factView(f, names)), total: out.total };
  },
});

export const eventKinds = twin({
  id: 'events.kinds',
  summary: 'The fact kinds of the filter: the registered kinds, then one per live goal',
  output: z.object({ rows: z.array(z.object({ name: z.string(), label: z.string() })) }),
  async handle({ ctx, scope }) {
    const goals = await ctx.get(PARTNER_GOALS).live(scope.org.id);
    return { rows: [...ctx.get(FACT_KINDS).list().map((k) => ({ name: k.name, label: k.label })), ...goals.map((g) => ({ name: `goal.${g.number}`, label: g.name }))] };
  },
});

/** Mounts the event routes: each needs `events.read`, the operator `partners.read`. */
export function mountEventTwins(t: TwinBuilder): void {
  const read = { leaf: 'events.read', operator: 'partners.read' };
  t.mountTwin('/events', listEvents, read);
  t.mountTwin('/events/kinds', eventKinds, read);
}

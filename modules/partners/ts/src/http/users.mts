// The twin routes of the Users page: the users of the partner with the filters range, link, goal and
// search, and one user with its facts for the drawer.
import type { TwinBuilder } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { partnerRow } from '../partner/services/kind.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { goalKind } from '../services/facts-kinds.mts';
import { figureTwin, hiddenKinds, payments } from '../services/figure-marks.mts';
import type { PartnerUserRow } from '../services/facts-users.mts';
import { PARTNER_FACTS, PARTNER_USERS, USER_COLUMNS } from '../services/registries-tokens.mts';
import { factSchema, factView } from './events.mts';

const twin = figureTwin;

export const partnerUserSchema = z.object({
  userId: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  joinedAt: z.string(),
  linkId: z.string(),
  linkCode: z.number().int(),
  linkName: z.string(),
  clickId: z.string().nullable(),
  country: z.string().nullable(),
  goals: z.array(z.number().int()),
  utm: z.record(z.string(), z.string()),
  paidMinor: payments(z.number().int()),
  columns: z.record(z.string(), z.union([z.string(), z.number()])),
});

const userView = (u: PartnerUserRow, hidden: ReadonlySet<string>): z.infer<typeof partnerUserSchema> => ({ ...u, joinedAt: u.joinedAt.toISOString(), goals: u.goals.filter((n) => !hidden.has(goalKind(n))) });

export const listUsers = twin({
  id: 'users.list',
  summary: 'List the users of the partner, the newest first',
  input: z.object({
    range: rangeField,
    linkId: z.uuid().optional(),
    goal: z.number().int().min(1).optional(),
    q: z.string().trim().max(200).optional(),
    ...pageInput().shape,
  }),
  output: z.object({
    rows: z.array(partnerUserSchema),
    total: z.number().int(),
    /** The product columns, in order, for the head of the table. */
    columns: z.array(z.object({ name: z.string(), label: z.string() })),
    currency: z.string(),
  }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const hidden = await hiddenKinds(ctx, scope);
    const columns = ctx.get(USER_COLUMNS).list().map((c) => ({ name: c.name, label: c.label }));
    if (input.goal !== undefined && hidden.has(goalKind(input.goal))) return { rows: [], total: 0, columns, currency: partner.currency };
    const out = await ctx.get(PARTNER_USERS).list(partner, {
      window: rangeWindow(input.range, ctx.get(CLOCK).date()),
      ...(input.linkId !== undefined ? { linkId: input.linkId } : {}),
      ...(input.goal !== undefined ? { goal: input.goal } : {}),
      ...(input.q !== undefined ? { q: input.q } : {}),
      page: input.page,
      pageSize: input.pageSize,
    });
    return { rows: out.rows.map((u) => userView(u, hidden)), total: out.total, columns, currency: partner.currency };
  },
});

export const getUser = twin({
  id: 'users.get',
  summary: 'One user of the partner with its facts, the oldest first',
  input: z.object({ userId: z.uuid() }),
  output: z.object({ user: partnerUserSchema, events: z.array(factSchema) }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const user = await ctx.get(PARTNER_USERS).get(partner, input.userId);
    const [events, hidden] = await Promise.all([ctx.get(PARTNER_FACTS).timeline(partner.id, input.userId), hiddenKinds(ctx, scope)]);
    const names = new Map([[user.userId, { name: user.name }]]);
    return { user: userView(user, hidden), events: events.filter((f) => !hidden.has(f.kind)).map((f) => factView(f, names)) };
  },
});

/** Mounts the user routes: each needs `users.read`, the operator `partners.read`. */
export function mountUserTwins(t: TwinBuilder): void {
  const read = { leaf: 'users.read', operator: 'partners.read' };
  t.mountTwin('/users', listUsers, read);
  t.mountTwin('/users/:userId', getUser, read);
}

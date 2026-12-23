// The operator endpoints of the partners: the list, a new partner, one partner, its name, owner,
// active switch and removal, and the partner of a user. Each write is audited by the service.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { needsEach } from '@launchwrighthq/console';
import { DB, pageInput } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { PARTNER_STATUSES, type PartnerRow } from '../../schema.mts';
import { partnerFeatures } from '../../services/access.mts';
import { PARTNER_STATES, type PartnerListRow } from '../../services/partners.mts';
import { OFFER_KINDS } from '../../services/registries-tokens.mts';
import { PARTNER_ACCOUNTS, PARTNER_MEMBERS, PARTNERS } from '../../tokens.mts';
import { NO_FIGURES, type PartnerListFigures, partnerListFigures } from '../services/list-figures.mts';

export const partnerSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  slug: z.string(),
  name: z.string(),
  status: z.enum(PARTNER_STATUSES),
  house: z.boolean(),
  ownerId: z.string(),
  ownerName: z.string().nullable(),
  ownerEmail: z.string().nullable(),
  /** The live members beside the owner. */
  members: z.number().int(),
  /** The feature switches that are on. */
  features: z.array(z.string()),
  /** The live links, and the users who came through them with a claim that is not rejected. */
  links: z.number().int(),
  users: z.number().int(),
  /** The names of the active integrations. */
  integrations: z.array(z.string()),
  /** The labels of the offers that the live links give. */
  offers: z.array(z.string()),
  /** The payments of all time in the partner currency: gross, and net of the refunded ones. */
  netMinor: z.number().int(),
  grossMinor: z.number().int(),
  currency: z.string(),
  createdAt: z.string(),
  removedAt: z.string().nullable(),
});
export type PartnerView = z.infer<typeof partnerSchema>;

export function partnerView(p: PartnerListRow, f: PartnerListFigures): PartnerView {
  return {
    id: p.id,
    tenantId: p.tenantId,
    slug: p.slug,
    name: p.name,
    status: p.status as PartnerView['status'],
    house: p.house,
    ownerId: p.ownerId,
    ownerName: p.ownerName,
    ownerEmail: p.ownerEmail,
    members: p.members,
    features: partnerFeatures(p),
    links: f.links,
    users: f.users,
    integrations: f.integrations,
    offers: f.offers,
    netMinor: f.netMinor,
    grossMinor: f.grossMinor,
    currency: p.currency,
    createdAt: p.createdAt.toISOString(),
    removedAt: p.removedAt?.toISOString() ?? null,
  };
}

/** The views of list rows with the program figures of each, and the label of each offer kind. */
async function viewsOf(ctx: RequestContext, rows: readonly PartnerListRow[]): Promise<PartnerView[]> {
  const figures = await partnerListFigures(ctx.get(DB), rows);
  const kinds = ctx.get(OFFER_KINDS);
  return rows.map((p) => {
    const f = figures.get(p.id) ?? NO_FIGURES;
    return partnerView(p, { ...f, offers: f.offers.map((k) => kinds.find(k)?.label ?? k) });
  });
}

/** The view of one partner: its owner, its count of live members and its program figures. */
async function viewOf(ctx: RequestContext, p: PartnerRow): Promise<PartnerView> {
  const [people, roster] = await Promise.all([ctx.get(PARTNERS).people(p.tenantId, [p.ownerId]), p.status === 'removed' ? Promise.resolve([]) : ctx.get(PARTNER_MEMBERS).list(p)]);
  const owner = people.get(p.ownerId);
  const [view] = await viewsOf(ctx, [{ ...p, ownerName: owner?.name ?? null, ownerEmail: owner?.email ?? null, members: Math.max(0, roster.length - 1) }]);
  return view as PartnerView;
}

const slugInput = z.object({ slug: z.string().min(1).max(64) });

async function partnerOf(ctx: RequestContext, slug: string): Promise<PartnerRow> {
  return ctx.get(PARTNERS).require(rbacActor(ctx).tenantId, slug);
}

export const listPartners = endpoint({
  summary: 'List the partners',
  tags: ['console'],
  input: z.object({ state: z.enum(PARTNER_STATES).optional(), q: z.string().trim().max(200).optional(), ...pageInput().shape }),
  output: z.object({ rows: z.array(partnerSchema), total: z.number().int() }),
  permission: 'partners.read',
  async handle({ input, ctx }) {
    const page = await ctx.get(PARTNERS).page(rbacActor(ctx).tenantId, {
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.q ? { q: input.q } : {}),
      page: input.page,
      pageSize: input.pageSize,
    });
    return { rows: await viewsOf(ctx, page.rows), total: page.total };
  },
});

export const createPartner = endpoint({
  summary: 'Create a partner',
  tags: ['console'],
  input: z.object({ owner: z.string().trim().min(1).max(320), slug: z.string().trim(), name: z.string(), house: z.boolean().optional() }),
  output: partnerSchema,
  permission: 'partners.write',
  status: 201,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const owner = await ctx.get(PARTNER_ACCOUNTS).resolve(actor.tenantId, input.owner);
    const row = await ctx.get(PARTNERS).create({ tenantId: actor.tenantId, ownerId: owner.userId, slug: input.slug, name: input.name, ...(input.house !== undefined ? { house: input.house } : {}) }, actor);
    return viewOf(ctx, row);
  },
});

export const getPartner = endpoint({
  summary: 'Read a partner',
  tags: ['console'],
  input: slugInput,
  output: partnerSchema,
  permission: 'partners.read',
  async handle({ input, ctx }) {
    return viewOf(ctx, await partnerOf(ctx, input.slug));
  },
});

export const updatePartner = endpoint({
  summary: 'Rename a partner',
  tags: ['console'],
  input: slugInput.extend({ name: z.string() }),
  output: partnerSchema,
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const row = await partnerOf(ctx, input.slug);
    return viewOf(ctx, await ctx.get(PARTNERS).rename(actor.tenantId, row.id, input.name, actor));
  },
});

export const setPartnerOwner = endpoint({
  summary: 'Hand a partner to another account',
  tags: ['console'],
  input: slugInput.extend({ account: z.string().trim().min(1).max(320) }),
  output: partnerSchema,
  permission: 'partners.write',
  /** The new owner opens the whole partner console, as Log in as does. */
  gate: (ctx) => needsEach(ctx, ['partners.login_as']),
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const row = await partnerOf(ctx, input.slug);
    const owner = await ctx.get(PARTNER_ACCOUNTS).resolve(actor.tenantId, input.account);
    return viewOf(ctx, await ctx.get(PARTNERS).setOwner(actor.tenantId, row.id, owner.userId, actor));
  },
});

export const setPartnerActive = endpoint({
  summary: 'Turn a partner on or off',
  tags: ['console'],
  input: slugInput.extend({ active: z.boolean() }),
  output: partnerSchema,
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const row = await partnerOf(ctx, input.slug);
    return viewOf(ctx, await ctx.get(PARTNERS).setActive(actor.tenantId, row.id, { active: input.active }, actor));
  },
});

export const removePartner = endpoint({
  summary: 'Remove a partner',
  tags: ['console'],
  input: slugInput,
  output: partnerSchema,
  permission: 'partners.write',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const row = await partnerOf(ctx, input.slug);
    return viewOf(ctx, await ctx.get(PARTNERS).remove(actor.tenantId, row.id, actor));
  },
});

export const partnerOfUser = endpoint({
  summary: 'The partner that a user owns or is a member of',
  tags: ['console'],
  input: z.object({ userId: z.uuid() }),
  output: z.object({ partner: partnerSchema.nullable(), role: z.enum(['owner', 'member']).nullable() }),
  permission: 'partners.read',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const found = await ctx.get(PARTNERS).ofUser(actor.tenantId, input.userId, { inactive: true });
    return found === null ? { partner: null, role: null } : { partner: await viewOf(ctx, found.partner), role: found.role };
  },
});

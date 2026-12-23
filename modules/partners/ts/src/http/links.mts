// The twin routes of the Links page: one handler for the member at `/v1/partner-console/links` and
// for the operator at `/v1/console/partners/:slug/links`.
import type { TwinBuilder } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import { asTenant, DB, type Db, withTx } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { granterOf, partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import { type LinkRow, type PartnerRow, TRACKING_LINK_KINDS } from '../schema.mts';
import type { LinkDomain } from '../services/domains-links.mts';
import { PARTNER_DOMAINS } from '../services/domains-tokens.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, payments } from '../services/figure-marks.mts';
import { PARTNER_BOT_LINKS } from '../services/bots-setup.mts';
import { FACE_ORDER, type LinkFace } from '../services/links-addresses.mts';
import { type LinkCounts, linkCounts } from '../services/links-counts.mts';
import { facesOfLinks } from '../services/links-faces.mts';
import { SYSTEM_LINK_PARAMS } from '../services/links-params.mts';
import { goalPromptSchema, LINK_NAME_MAX, linkOfferSchema, linkParamSchema, linkTargetSchema } from '../services/links-rules.mts';
import type { LinkPatch, PartnerLinkService } from '../services/links.mts';
import { PARTNER_PLACEMENTS } from '../services/landings-provider.mts';
import { type PlacementInput, placementInputSchema } from '../services/placements.mts';
import { shareOptionsOf } from '../services/share-options.mts';
import { counterOptions } from '../services/counters.mts';
import { CONTENT_TARGETS, OFFER_KINDS, PARTNER_LINKS, PARTNER_OFFERS, USAGE_COUNTERS } from '../services/registries-tokens.mts';
import { PARTNER_TAGS } from '../services/integrations-tokens.mts';
import { TAG_NAME_MAX, type TagRef } from '../services/tags.mts';

const twin = figureTwin;

const countsSchema = z.object({
  opens: z.number().int(),
  newUsers: z.number().int(),
  goalMet: z.number().int(),
  revenueMinor: payments(z.number().int()),
  lastEventAt: z.string().nullable(),
  missingParams: z.number().int(),
});

export const linkSchema = z.object({
  id: z.string(),
  code: z.number().int(),
  name: z.string(),
  kind: z.enum(TRACKING_LINK_KINDS),
  target: linkTargetSchema.nullable(),
  /** The offer of the link, with the users who took it through the link. */
  offer: z.object({ kind: z.string(), fields: z.record(z.string(), z.unknown()), limit: z.number().int().nullable(), taken: z.number().int() }).nullable(),
  goalPrompt: goalPromptSchema.nullable(),
  params: z.array(z.object({ name: z.string(), from: z.string().optional(), enabled: z.boolean(), required: z.boolean() })),
  /** The addresses by kind, with no parameter: the app for a direct link, the landing page for a landing link, the partner's bot for a bot link. */
  faces: z.array(z.object({ kind: z.enum(FACE_ORDER), url: z.string() })),
  /** The domain of the link, whose hostname its addresses use, or null for the address of the app. */
  domain: z.object({ id: z.string(), hostname: z.string(), state: z.string() }).nullable().optional(),
  /** The tags of the link, by name. */
  tags: z.array(z.object({ id: z.string(), name: z.string() })),
  counts: countsSchema,
  createdAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type LinkView = z.infer<typeof linkSchema>;

export const linkListSchema = z.object({
  rows: z.array(linkSchema),
  /** The live links and the cap: the "n of max" of the page. */
  live: z.number().int(),
  max: z.number().int(),
  /** The claims of the range that lack a required parameter, over all links. */
  missingParams: z.number().int(),
  currency: z.string(),
});

/** The items that one search of the target picker gives. */
const TARGETS_SHOWN = 20;

const EMPTY_COUNTS: LinkCounts = { opens: 0, newUsers: 0, goalMet: 0, revenueMinor: 0, lastEventAt: null, missingParams: 0 };

/** The domain of each link by link id. Without the domains part, no link has one. */
export async function domainsOf(ctx: RequestContext, rows: readonly LinkRow[]): Promise<Map<string, LinkDomain>> {
  return ctx.container.has(PARTNER_DOMAINS) ? ctx.get(PARTNER_DOMAINS).links.ofLinks(rows.map((l) => l.id)) : new Map();
}

/** The addresses of each link by link id. While the bots part is off, a bot link has none. */
const facesOf = (ctx: RequestContext, rows: readonly LinkRow[], domains: ReadonlyMap<string, LinkDomain>): Promise<Map<string, LinkFace[]>> =>
  facesOfLinks(ctx.get(DB), rows, {
    share: shareOptionsOf(ctx.container),
    domains,
    botsOf: (ids) => (ctx.container.has(PARTNER_BOT_LINKS) ? ctx.get(PARTNER_BOT_LINKS).botsOf(ids) : Promise.resolve(new Map())),
  });

/** What a view shows beside the row of a link. */
interface LinkParts {
  faces: LinkFace[];
  counts: LinkCounts;
  tags: readonly TagRef[];
  /** The users who took the offer of the link. */
  taken: number;
  domain: LinkDomain | undefined;
}

function linkView(l: LinkRow, { faces, counts, tags, taken, domain }: LinkParts): LinkView {
  return {
    id: l.id,
    code: l.code,
    name: l.name,
    kind: l.kind as LinkView['kind'],
    target: l.target,
    offer: l.offer === null ? null : { ...l.offer, taken },
    goalPrompt: l.goalPrompt,
    params: l.params,
    faces,
    domain: domain === undefined ? null : { id: domain.domainId, hostname: domain.hostname, state: domain.state },
    tags: [...tags],
    counts: { ...counts, lastEventAt: counts.lastEventAt?.toISOString() ?? null },
    createdAt: l.createdAt.toISOString(),
    archivedAt: l.archivedAt?.toISOString() ?? null,
  };
}

/** The views of the links with their addresses, tags, offers taken and domains. A link that `counts` leaves out has empty figures. */
export async function linkViews(ctx: RequestContext, rows: readonly LinkRow[], counts: ReadonlyMap<string, LinkCounts> = new Map()): Promise<LinkView[]> {
  const ids = rows.map((l) => l.id);
  const domains = await domainsOf(ctx, rows);
  const [faces, tags, taken] = await Promise.all([facesOf(ctx, rows, domains), ctx.get(PARTNER_TAGS).ofRows('links', ids), ctx.get(PARTNER_OFFERS).taken(ids)]);
  return rows.map((l) => linkView(l, { faces: faces.get(l.id) ?? [], counts: counts.get(l.id) ?? EMPTY_COUNTS, tags: tags.get(l.id) ?? [], taken: taken.get(l.id) ?? 0, domain: domains.get(l.id) }));
}

/** The view of one link. */
export const oneLinkView = async (ctx: RequestContext, link: LinkRow, counts?: ReadonlyMap<string, LinkCounts>): Promise<LinkView> => (await linkViews(ctx, [link], counts))[0] as LinkView;

const writeFields = {
  name: z.string().max(LINK_NAME_MAX * 2),
  target: linkTargetSchema.nullable().optional(),
  offer: linkOfferSchema.nullable().optional(),
  goalPrompt: goalPromptSchema.nullable().optional(),
  params: z.array(linkParamSchema).max(40).optional(),
  /** A domain id, `auto` for the least used domain of ours, or null for the address of the app. Absent: no change. */
  domain: z.union([z.literal('auto'), z.uuid()]).nullable().optional(),
  /** The placement of a landing link. The link and its placement save together or not at all. */
  landing: placementInputSchema.optional(),
};

/** The fields of a link write without the placement and the ones that the input left out, so a patch changes only what it names. */
function patchOf(input: { [K in keyof z.output<z.ZodObject<typeof writeFields>>]?: z.output<z.ZodObject<typeof writeFields>>[K] | undefined }): LinkPatch {
  const out: LinkPatch = {};
  if (input.name !== undefined) out.name = input.name;
  if (input.target !== undefined) out.target = input.target;
  if (input.offer !== undefined) out.offer = input.offer;
  if (input.goalPrompt !== undefined) out.goalPrompt = input.goalPrompt;
  if (input.params !== undefined) out.params = input.params;
  if (input.domain !== undefined) out.domain = input.domain;
  return out;
}

/** Runs a link write, in one transaction with the write of the placement when the input has one. */
function writeLink(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, landing: PlacementInput | undefined, write: (links: PartnerLinkService) => Promise<LinkRow>): Promise<LinkRow> {
  const links = ctx.get(PARTNER_LINKS);
  if (landing === undefined) return write(links);
  return ctx.get(PARTNER_PLACEMENTS).withLink(partner, (tx: Db) => write(withTx(links, tx)), landing, granterOf(scope).actor);
}

const idInput = z.object({ id: z.uuid() });

const linkOf = async (ctx: RequestContext, scope: Parameters<typeof partnerRow>[1], id: string): Promise<{ partner: PartnerRow; link: LinkRow }> => {
  const partner = await partnerRow(ctx, scope);
  return { partner, link: await ctx.get(PARTNER_LINKS).get(partner, id) };
};

export const listLinks = twin({
  id: 'links.list',
  summary: 'List the links of the partner with their tags and their figures in a range',
  input: z.object({
    range: rangeField,
    kind: z.enum(TRACKING_LINK_KINDS).optional(),
    q: z.string().trim().max(100).optional(),
    /** Only the links that carry the tag of this name. */
    tag: z.string().trim().min(1).max(TAG_NAME_MAX * 2).optional(),
    deleted: z.boolean().default(false),
  }),
  output: linkListSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const service = ctx.get(PARTNER_LINKS);
    const all = await service.rows(partner.id, { deleted: input.deleted });
    const text = input.q?.toLowerCase() ?? '';
    const tagged = input.tag === undefined ? null : new Set(await ctx.get(PARTNER_TAGS).rowsNamed(partner.id, 'links', input.tag));
    const rows = all.filter(
      (l) => (input.kind === undefined || l.kind === input.kind) && (text === '' || l.name.toLowerCase().includes(text) || String(l.code) === text) && (tagged === null || tagged.has(l.id)),
    );
    const counts = await linkCounts(ctx.get(DB), partner, rows, rangeWindow(input.range, ctx.get(CLOCK).date()), await hiddenKinds(ctx, scope));
    const views = await linkViews(ctx, rows, counts);
    const live = all.filter((l) => l.archivedAt === null).length;
    return { rows: views, live, max: service.cap(partner), missingParams: views.reduce((n, v) => n + v.counts.missingParams, 0), currency: partner.currency };
  },
});

export const getLink = twin({
  id: 'links.get',
  summary: 'One link with its figures in a range',
  input: z.object({ id: z.uuid(), range: rangeField }),
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    const { partner, link } = await linkOf(ctx, scope, input.id);
    const counts = await linkCounts(ctx.get(DB), partner, [link], rangeWindow(input.range, ctx.get(CLOCK).date()), await hiddenKinds(ctx, scope));
    return await oneLinkView(ctx, link, counts);
  },
});

export const createLink = twin({
  id: 'links.create',
  method: 'POST',
  summary: 'Make a link, with its placement for a landing link; its kind never changes',
  input: z.object({ ...writeFields, kind: z.enum(TRACKING_LINK_KINDS).default('direct') }),
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const made = await writeLink(ctx, scope, partner, input.landing, (links) => links.create(partner, { ...patchOf(input), name: input.name, kind: input.kind }, granterOf(scope).actor));
    return await oneLinkView(ctx, made);
  },
});

export const updateLink = twin({
  id: 'links.update',
  method: 'PATCH',
  summary: 'Change the name, target, offer, goal prompt, parameters or placement of a link',
  input: z.object({ id: z.uuid(), ...writeFields, name: writeFields.name.optional() }),
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    return await oneLinkView(ctx, await writeLink(ctx, scope, partner, input.landing, (links) => links.update(partner, input.id, patchOf(input), granterOf(scope).actor)));
  },
});

export const archiveLink = twin({
  id: 'links.archive',
  method: 'POST',
  summary: 'Delete a link softly; its address keeps working',
  input: idInput,
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    return await oneLinkView(ctx, await ctx.get(PARTNER_LINKS).archive(await partnerRow(ctx, scope), input.id, granterOf(scope).actor));
  },
});

export const restoreLink = twin({
  id: 'links.restore',
  method: 'POST',
  summary: 'Bring a deleted link back',
  input: idInput,
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    return await oneLinkView(ctx, await ctx.get(PARTNER_LINKS).restore(await partnerRow(ctx, scope), input.id, granterOf(scope).actor));
  },
});

export const purgeLink = twin({
  id: 'links.purge',
  method: 'DELETE',
  summary: 'Delete a link that nobody used, for good',
  input: idInput,
  output: z.object({ id: z.string() }),
  async handle({ ctx, scope, input }) {
    await ctx.get(PARTNER_LINKS).purge(await partnerRow(ctx, scope), input.id, granterOf(scope).actor);
    return { id: input.id };
  },
});

export const linkOptions = twin({
  id: 'links.options',
  summary: 'The content targets, the offers, the usage counters and the system parameters of the link dialog',
  output: z.object({
    targets: z.array(z.object({ name: z.string(), label: z.string(), position: z.object({ label: z.string(), max: z.number() }).nullable() })),
    /** `fields` is the JSON schema of the fields that a partner fills in. */
    offers: z.array(z.object({ name: z.string(), label: z.string(), needsTarget: z.boolean(), fields: z.record(z.string(), z.unknown()) })),
    counters: z.array(z.object({ name: z.string(), label: z.string() })),
    params: z.array(z.string()),
  }),
  handle({ ctx }) {
    return {
      targets: ctx.get(CONTENT_TARGETS).list().map((t) => ({ name: t.name, label: t.label, position: t.position ?? null })),
      offers: ctx.get(OFFER_KINDS).list().map((o) => ({ name: o.name, label: o.label, needsTarget: o.needsTarget === true, fields: z.toJSONSchema(o.fields, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown> })),
      counters: counterOptions(ctx.get(USAGE_COUNTERS)),
      params: [...SYSTEM_LINK_PARAMS],
    };
  },
});

const targetItem = z.object({ key: z.string(), title: z.string(), art: z.string().nullable() });

export const searchTargets = twin({
  id: 'links.targets',
  summary: 'Search the items of one content target for the target picker',
  input: z.object({
    kind: z.string().min(1).max(40),
    q: z.string().trim().max(100).default(''),
    /** The key of the item that the picker holds, which the search may leave out. */
    key: z.string().max(200).optional(),
  }),
  /** `picked` is the live item of `key`, or null. */
  output: z.object({ rows: z.array(targetItem), picked: targetItem.nullable() }),
  async handle({ ctx, scope, input }) {
    const target = ctx.get(CONTENT_TARGETS).find(input.kind);
    if (target === undefined) return { rows: [], picked: null };
    const { tenantId } = scope.org;
    const at = { db: ctx.get(DB), tenantId };
    const [rows, picked] = await asTenant(tenantId, () => Promise.all([target.search(at, input.q, TARGETS_SHOWN), input.key === undefined || input.key === '' ? null : target.describe(at, input.key)]));
    return { rows, picked };
  },
});

/** Mounts the link routes. A read needs `links.read` (operator `partners.read`), a write `links.write` (operator `partners.write`). */
export function mountLinkTwins(t: TwinBuilder): void {
  const read = { leaf: 'links.read', operator: 'partners.read' };
  const write = { leaf: 'links.write', operator: 'partners.write' };
  t.mountTwin('/links', listLinks, read);
  t.mountTwin('/links', createLink, write);
  t.mountTwin('/links/options', linkOptions, read);
  t.mountTwin('/links/targets', searchTargets, write);
  t.mountTwin('/links/:id', getLink, read);
  t.mountTwin('/links/:id', updateLink, write);
  t.mountTwin('/links/:id', purgeLink, write);
  t.mountTwin('/links/:id/archive', archiveLink, write);
  t.mountTwin('/links/:id/restore', restoreLink, write);
}

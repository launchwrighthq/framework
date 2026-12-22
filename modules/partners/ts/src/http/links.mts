// The twin routes of the Links page: one handler for the member at `/v1/partner-console/links` and
// for the operator at `/v1/console/partners/:slug/links`.
import { AUTH } from '@launchwrighthq/auth';
import type { TwinBuilder } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import { asTenant, DB } from '@launchwrighthq/db';
import { CLOCK, CONFIG, z } from '@launchwrighthq/kernel';
import type { ReferralsConfig } from '@launchwrighthq/referrals';
import type { ShareOptions } from '@launchwrighthq/referrals/client';
import { granterOf, partnerRow } from '../partner/services/kind.mts';
import { type LinkRow, type PartnerRow, TRACKING_LINK_KINDS } from '../schema.mts';
import type { LinkDomain } from '../services/domains-links.mts';
import { PARTNER_DOMAINS } from '../services/domains-tokens.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, payments } from '../services/figure-marks.mts';
import { directFaces, type LinkFace } from '../services/links-addresses.mts';
import { type LinkCounts, linkCounts } from '../services/links-counts.mts';
import { goalPromptSchema, LINK_NAME_MAX, linkOfferSchema, linkParamSchema, linkTargetSchema, SYSTEM_LINK_PARAMS } from '../services/links-rules.mts';
import type { LinkPatch } from '../services/links.mts';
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
  opensTelegram: z.boolean(),
  /** The offer of the link, with the users who took it through the link. */
  offer: z.object({ kind: z.string(), fields: z.record(z.string(), z.unknown()), limit: z.number().int().nullable(), taken: z.number().int() }).nullable(),
  goalPrompt: goalPromptSchema.nullable(),
  params: z.array(z.object({ name: z.string(), from: z.string().optional(), enabled: z.boolean(), required: z.boolean() })),
  faces: z.array(z.object({ kind: z.string(), url: z.string() })),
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

const EMPTY_COUNTS: LinkCounts = { opens: 0, newUsers: 0, goalMet: 0, revenueMinor: 0, lastEventAt: null, missingParams: 0 };

/** The addresses of the share URLs of `referrals`: the web origin is `auth.baseUrl`. */
export function shareOptionsOf(ctx: RequestContext): ShareOptions {
  const share = ctx.get(CONFIG).section<ReferralsConfig>('referrals').share;
  const origin = ctx.get(AUTH).config.baseUrl;
  return { path: share.path, ...(origin !== undefined ? { origin } : {}), ...(share.bot !== null ? { bot: share.bot } : {}), ...(share.app !== null ? { app: share.app } : {}) };
}

/** The domain of each link by link id. Without the domains part, no link has one. */
export async function domainsOf(ctx: RequestContext, rows: readonly LinkRow[]): Promise<Map<string, LinkDomain>> {
  return ctx.container.has(PARTNER_DOMAINS) ? ctx.get(PARTNER_DOMAINS).links.ofLinks(rows.map((l) => l.id)) : new Map();
}

/** The faces of a link: on the hostname of its domain when it names one. */
export const facesOf = (l: LinkRow, share: ShareOptions, domain: LinkDomain | undefined): LinkFace[] => directFaces(l.token, share, domain?.hostname ?? null);

export function linkView(l: LinkRow, faces: LinkFace[], counts: LinkCounts = EMPTY_COUNTS, tags: readonly TagRef[] = [], taken = 0, domain?: LinkDomain): LinkView {
  return {
    id: l.id,
    code: l.code,
    name: l.name,
    kind: l.kind as LinkView['kind'],
    target: l.target,
    opensTelegram: l.opensTelegram,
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

const writeFields = {
  name: z.string().max(LINK_NAME_MAX * 2),
  target: linkTargetSchema.nullable().optional(),
  opensTelegram: z.boolean().optional(),
  offer: linkOfferSchema.nullable().optional(),
  goalPrompt: goalPromptSchema.nullable().optional(),
  params: z.array(linkParamSchema).max(40).optional(),
  /** A domain id, `auto` for the least used domain of ours, or null for the address of the app. Absent: no change. */
  domain: z.union([z.literal('auto'), z.uuid()]).nullable().optional(),
};

/** The fields of a link write without the ones that the input left out, so a patch changes only what it names. */
function patchOf(input: { [K in keyof z.output<z.ZodObject<typeof writeFields>>]?: z.output<z.ZodObject<typeof writeFields>>[K] | undefined }): LinkPatch {
  const out: LinkPatch = {};
  if (input.name !== undefined) out.name = input.name;
  if (input.target !== undefined) out.target = input.target;
  if (input.opensTelegram !== undefined) out.opensTelegram = input.opensTelegram;
  if (input.offer !== undefined) out.offer = input.offer;
  if (input.goalPrompt !== undefined) out.goalPrompt = input.goalPrompt;
  if (input.params !== undefined) out.params = input.params;
  if (input.domain !== undefined) out.domain = input.domain;
  return out;
}

const idInput = z.object({ id: z.uuid() });

/** The tags of the links by link id. */
const tagsOf = (ctx: RequestContext, rows: readonly LinkRow[]): Promise<Map<string, TagRef[]>> => ctx.get(PARTNER_TAGS).ofRows('links', rows.map((l) => l.id));

/** The view of one written link: its faces, its tags and empty counts, as a new or changed row has. */
const written = async (ctx: RequestContext, l: LinkRow): Promise<LinkView> => {
  const [tags, taken, domains] = await Promise.all([tagsOf(ctx, [l]), ctx.get(PARTNER_OFFERS).taken([l.id]), domainsOf(ctx, [l])]);
  const domain = domains.get(l.id);
  return linkView(l, facesOf(l, shareOptionsOf(ctx), domain), EMPTY_COUNTS, tags.get(l.id), taken.get(l.id), domain);
};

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
    const ids = rows.map((l) => l.id);
    const hidden = await hiddenKinds(ctx, scope);
    const [counts, tags, taken, domains] = await Promise.all([
      linkCounts(ctx.get(DB), partner, rows, rangeWindow(input.range, ctx.get(CLOCK).date()), hidden),
      tagsOf(ctx, rows),
      ctx.get(PARTNER_OFFERS).taken(ids),
      domainsOf(ctx, rows),
    ]);
    const share = shareOptionsOf(ctx);
    const live = all.filter((l) => l.archivedAt === null).length;
    const views = rows.map((l) => linkView(l, facesOf(l, share, domains.get(l.id)), counts.get(l.id), tags.get(l.id), taken.get(l.id), domains.get(l.id)));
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
    const hidden = await hiddenKinds(ctx, scope);
    const [counts, tags, taken, domains] = await Promise.all([
      linkCounts(ctx.get(DB), partner, [link], rangeWindow(input.range, ctx.get(CLOCK).date()), hidden),
      tagsOf(ctx, [link]),
      ctx.get(PARTNER_OFFERS).taken([link.id]),
      domainsOf(ctx, [link]),
    ]);
    const domain = domains.get(link.id);
    return linkView(link, facesOf(link, shareOptionsOf(ctx), domain), counts.get(link.id), tags.get(link.id), taken.get(link.id), domain);
  },
});

export const createLink = twin({
  id: 'links.create',
  method: 'POST',
  summary: 'Make a link; its kind never changes',
  input: z.object({ ...writeFields, kind: z.enum(TRACKING_LINK_KINDS).default('direct') }),
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const made = await ctx.get(PARTNER_LINKS).create(partner, { ...patchOf(input), name: input.name, kind: input.kind }, granterOf(scope).actor);
    return await written(ctx, made);
  },
});

export const updateLink = twin({
  id: 'links.update',
  method: 'PATCH',
  summary: 'Change the name, target, offer, goal prompt or parameters of a link',
  input: z.object({ id: z.uuid(), ...writeFields, name: writeFields.name.optional() }),
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    return await written(ctx, await ctx.get(PARTNER_LINKS).update(partner, input.id, patchOf(input), granterOf(scope).actor));
  },
});

export const archiveLink = twin({
  id: 'links.archive',
  method: 'POST',
  summary: 'Delete a link softly; its address keeps working',
  input: idInput,
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    return await written(ctx, await ctx.get(PARTNER_LINKS).archive(await partnerRow(ctx, scope), input.id, granterOf(scope).actor));
  },
});

export const restoreLink = twin({
  id: 'links.restore',
  method: 'POST',
  summary: 'Bring a deleted link back',
  input: idInput,
  output: linkSchema,
  async handle({ ctx, scope, input }) {
    return await written(ctx, await ctx.get(PARTNER_LINKS).restore(await partnerRow(ctx, scope), input.id, granterOf(scope).actor));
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
    offers: z.array(z.object({ name: z.string(), label: z.string(), needsTarget: z.boolean() })),
    counters: z.array(z.object({ name: z.string(), label: z.string() })),
    params: z.array(z.string()),
  }),
  handle({ ctx }) {
    return {
      targets: ctx.get(CONTENT_TARGETS).list().map((t) => ({ name: t.name, label: t.label, position: t.position ?? null })),
      offers: ctx.get(OFFER_KINDS).list().map((o) => ({ name: o.name, label: o.label, needsTarget: o.needsTarget === true })),
      counters: counterOptions(ctx.get(USAGE_COUNTERS)),
      params: [...SYSTEM_LINK_PARAMS],
    };
  },
});

export const searchTargets = twin({
  id: 'links.targets',
  summary: 'Search the items of one content target for the target picker',
  input: z.object({ kind: z.string().min(1).max(40), q: z.string().trim().max(100).default('') }),
  output: z.object({ rows: z.array(z.object({ key: z.string(), title: z.string(), art: z.string().nullable() })) }),
  async handle({ ctx, scope, input }) {
    const target = ctx.get(CONTENT_TARGETS).find(input.kind);
    if (target === undefined) return { rows: [] };
    const { tenantId } = scope.org;
    return { rows: await asTenant(tenantId, () => target.search({ db: ctx.get(DB), tenantId }, input.q, 20)) };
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

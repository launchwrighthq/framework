// The twin routes of the Bots tab and the bot page: one handler for the member at
// `/v1/partner-console/bots` and for the operator at `/v1/console/partners/:slug/bots`. A read
// needs `links.read`, a write `links.write`; with the bots switch off, the partner routes answer 404.
import { randomUUID } from 'node:crypto';
import type { TwinBuilder } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, LOGGER, messageOf, z } from '@launchwrighthq/kernel';
import { granterOf, partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import type { BotArt, PartnerRow } from '../schema.mts';
import { botLinkUrls } from '../services/bot-links.mts';
import { PARTNER_BRAND_ARTS } from '../services/bots-arts.mts';
import { ART_PHOTO, ART_VIDEO, artPrefix } from '../services/bots-rules.mts';
import { PARTNER_BOT_ART, PARTNER_BOT_LINKS, PARTNER_BOT_MANAGER, PARTNER_BOT_REVIEW, PARTNER_BOTS, PARTNER_BOTS_CONFIG } from '../services/bots-setup.mts';
import { botFigures, botPeople, leaseInfo, readersOf } from '../services/bots-views.mts';
import { partnerError } from '../services/errors.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, payments } from '../services/figure-marks.mts';
import { linkCounts } from '../services/links-counts.mts';
import { activeOf, priorWindow } from './overview-parts.mts';
import { botSchema, editInput, faceOfInput, figuresSchema, leaseSchema, requestInput, usernameCheckSchema } from './bots-schema.mts';

const twin = figureTwin;
const idInput = z.object({ id: z.uuid() });

const listSchema = z.object({
  rows: z.array(botSchema),
  /** The live bots and the cap: the "n of max" of the tab. */
  live: z.number().int(),
  max: z.number().int(),
  /** False when the app runs no manager bot: the request button stays, and no bot goes live. */
  manager: z.boolean(),
});

/** A brand art must be one of the product; an upload must be in storage at the size that the art names. */
async function checkUpload(ctx: RequestContext, art: BotArt | null): Promise<void> {
  if (art?.kind === 'brand' && !ctx.get(PARTNER_BRAND_ARTS).has(art.key)) throw partnerError(400, 'partners.bot.art', 'The product has no brand art of that key. Pick one from the list.', { key: art.key });
  if (art?.kind !== 'upload') return;
  const store = ctx.container.has(PARTNER_BOT_ART) ? ctx.get(PARTNER_BOT_ART) : undefined;
  const head = store === undefined ? null : await store.head(art.key);
  if (head === null || head.size !== art.bytes) throw partnerError(400, 'partners.bot.art', 'The art upload is missing or incomplete. Upload it again.', { key: art.key });
}

async function viewsOf(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, ids?: readonly string[]) {
  const all = await ctx.get(PARTNER_BOTS).list(partner.id, { deleted: ids !== undefined });
  const rows = ids === undefined ? all : all.filter((b) => ids.includes(b.id));
  return ctx.get(PARTNER_BOT_REVIEW).views(scope.org.tenantId, partner.id, rows, { from: null, to: null });
}

async function oneView(ctx: RequestContext, scope: PartnerScope, partner: PartnerRow, id: string) {
  const [view] = await viewsOf(ctx, scope, partner, [id]);
  if (view === undefined) throw partnerError(404, 'partners.bot.unknown', `No bot ${id}.`, { bot: id });
  return view;
}

export const listBots = twin({
  id: 'bots.list',
  summary: 'The bots of the partner with their state, link, starts, opens and new users',
  input: z.object({ deleted: z.boolean().default(false) }),
  output: listSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const service = ctx.get(PARTNER_BOTS);
    const rows = await service.list(partner.id, { deleted: input.deleted });
    const views = await ctx.get(PARTNER_BOT_REVIEW).views(scope.org.tenantId, partner.id, rows, { from: null, to: null });
    return { rows: views, live: await service.live(partner.id), max: await service.cap(partner.id), manager: ctx.container.has(PARTNER_BOT_MANAGER) };
  },
});

export const checkBotUsername = twin({
  id: 'bots.username',
  summary: 'Check a bot username against our bots and Telegram while the partner types',
  input: z.object({ u: z.string().max(64), except: z.uuid().optional() }),
  output: usernameCheckSchema,
  handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_BOTS).checkUsername(scope.org.tenantId, input.u, { ...(input.except !== undefined ? { except: input.except } : {}), operator: scope.operatorView });
  },
});

export const requestBot = twin({
  id: 'bots.request',
  method: 'POST',
  summary: 'Request a bot: an operator reviews it and creates it in Telegram',
  input: requestInput,
  output: botSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    await checkUpload(ctx, input.art);
    const made = await ctx.get(PARTNER_BOTS).request(partner, { face: faceOfInput(input), suggestedUsername: input.suggestedUsername, note: input.note ?? null }, granterOf(scope).actor);
    return oneView(ctx, scope, partner, made.id);
  },
});

export const editBot = twin({
  id: 'bots.update',
  method: 'PATCH',
  summary: 'Change a bot; a live bot files an edit request with the whole face',
  input: editInput,
  output: botSchema.extend({ requestId: z.string().nullable() }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    await checkUpload(ctx, input.art);
    const out = await ctx.get(PARTNER_BOTS).edit(
      partner,
      input.id,
      { face: faceOfInput(input), ...(input.suggestedUsername !== undefined ? { suggestedUsername: input.suggestedUsername } : {}), ...(input.note !== undefined ? { note: input.note } : {}) },
      granterOf(scope).actor,
    );
    return { ...(await oneView(ctx, scope, partner, out.bot.id)), requestId: out.requestId };
  },
});

export const deleteBot = twin({
  id: 'bots.delete',
  method: 'DELETE',
  summary: 'Delete a bot; a bot that waits for review withdraws its request',
  input: idInput,
  output: botSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    await ctx.get(PARTNER_BOTS).remove(partner, input.id, granterOf(scope).actor);
    return oneView(ctx, scope, partner, input.id);
  },
});

const pageSchema = z.object({
  bot: botSchema,
  /** The figures of the range, and of the period of the same length before it (absent for `all`). */
  figures: figuresSchema,
  prior: figuresSchema.optional(),
  readers: z.number().int(),
  links: z.array(z.object({ id: z.string(), code: z.number().int(), name: z.string(), isDefault: z.boolean(), archived: z.boolean(), urls: z.array(z.object({ kind: z.string(), url: z.string() })), opens: z.number().int(), newUsers: z.number().int(), revenueMinor: payments(z.number().int()) })),
  currency: z.string(),
  /** New and returning users of the links of the bot per UTC day of the range. */
  usersPerDay: z.array(z.object({ day: z.string(), new: z.number().int(), returning: z.number().int() })),
  /** People of the links of the bot in the range who paid first, and who started their first content. */
  paying: payments(z.number().int()),
  playedFirst: z.number().int(),
  /** The lease of the bot, for an operator only. */
  lease: leaseSchema.nullable(),
});

export const getBot = twin({
  id: 'bots.get',
  summary: 'The bot page: counters, links with their addresses and figures, and the chat preview',
  input: z.object({ id: z.uuid(), range: rangeField }),
  output: pageSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const bot = await ctx.get(PARTNER_BOTS).get(partner.id, input.id);
    const db = ctx.get(DB);
    const now = ctx.get(CLOCK).date();
    const window = rangeWindow(input.range, now);
    const prior = priorWindow(window, now);
    const botLinks = await ctx.get(PARTNER_BOT_LINKS).linksOf(bot);
    const ids = botLinks.map((l) => l.id);
    const [view, figures, before, readers, counts, days, people] = await Promise.all([
      oneView(ctx, scope, partner, bot.id),
      botFigures(db, [bot.id], window),
      prior === null ? Promise.resolve(undefined) : botFigures(db, [bot.id], prior),
      readersOf(db, bot.id),
      linkCounts(db, partner, botLinks, window, await hiddenKinds(ctx, scope)),
      activeOf(db, { partner, window, linkIds: ids }),
      botPeople(db, partner.id, ids, window),
    ]);
    const live = bot.state === 'active' ? bot.username : null;
    const links = botLinks.map((l) => {
      const c = counts.get(l.id);
      return { id: l.id, code: l.code, name: l.name, isDefault: l.id === bot.linkId, archived: l.archivedAt !== null, urls: botLinkUrls(live, l.token, { isDefault: l.id === bot.linkId }), opens: c?.opens ?? 0, newUsers: c?.newUsers ?? 0, revenueMinor: c?.revenueMinor ?? 0 };
    });
    const empty = { starts: 0, blocked: 0, opens: 0, registered: 0 };
    const lease = scope.operatorView ? await leaseInfo(ctx.container.has(PARTNER_BOT_MANAGER) ? ctx.get(PARTNER_BOT_MANAGER) : undefined, bot) : null;
    const priorFigures = before === undefined ? undefined : (before.get(bot.id) ?? empty);
    const usersPerDay = days.map((d) => ({ day: d.day, new: d.new, returning: d.returning }));
    return { bot: view, figures: figures.get(bot.id) ?? empty, ...(priorFigures !== undefined ? { prior: priorFigures } : {}), readers, links, currency: partner.currency, usersPerDay, ...people, lease };
  },
});

export const botChecklist = twin({
  id: 'bots.checklist',
  summary: 'The BotFather checklist of a live bot, each row read from Telegram',
  input: idInput,
  output: z.object({ rows: z.array(z.object({ key: z.string(), label: z.string(), path: z.string(), status: z.enum(['done', 'todo', 'manual', 'unknown']) })), answered: z.boolean() }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const bot = await ctx.get(PARTNER_BOTS).get(partner.id, input.id);
    if (bot.telegramBotId === null || !ctx.container.has(PARTNER_BOT_MANAGER)) return { rows: [], answered: false };
    try {
      return { rows: await ctx.get(PARTNER_BOT_MANAGER).checklist(Number(bot.telegramBotId)), answered: true };
    } catch (cause) {
      ctx.get(LOGGER).warn('partners.bot.checklist_failed', { bot: bot.id, error: messageOf(cause) });
      return { rows: [], answered: false };
    }
  },
});

export const addBotLink = twin({
  id: 'bots.links.create',
  method: 'POST',
  summary: 'Add a link that opens the bot, inside the link cap',
  input: z.object({ id: z.uuid(), name: z.string().trim().min(1).max(40) }),
  output: z.object({ id: z.string(), code: z.number().int(), name: z.string(), urls: z.array(z.object({ kind: z.string(), url: z.string() })) }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const bot = await ctx.get(PARTNER_BOTS).get(partner.id, input.id);
    const link = await ctx.get(PARTNER_BOT_LINKS).create(partner, bot, { name: input.name }, granterOf(scope).actor);
    return { id: link.id, code: link.code, name: link.name, urls: botLinkUrls(bot.state === 'active' ? bot.username : null, link.token, { isDefault: false }) };
  },
});

export const uploadBotArt = twin({
  id: 'bots.art',
  method: 'POST',
  summary: 'An upload address for a welcome art: a picture of 1280 by 720 up to 5 MB, or an MP4 up to 20 MB and 60 s',
  input: z.object({
    media: z.enum(['photo', 'video']),
    contentType: z.string().max(100),
    bytes: z.number().int().min(1),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
    seconds: z.number().min(0).optional(),
  }),
  output: z.object({ url: z.string(), expiresAt: z.string(), art: z.object({ kind: z.literal('upload'), key: z.string(), media: z.enum(['photo', 'video']), bytes: z.number().int() }) }),
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const photo = input.media === 'photo';
    const rule = photo ? ART_PHOTO : ART_VIDEO;
    if (!(rule.types as readonly string[]).includes(input.contentType)) throw partnerError(400, 'partners.bot.art_type', `The art is one of ${rule.types.join(', ')}.`, { contentType: input.contentType });
    if (input.bytes > rule.maxBytes) throw partnerError(400, 'partners.bot.art_size', `The art is ${rule.maxBytes / 1024 / 1024} MB at most.`, { bytes: input.bytes });
    if (photo && (input.width !== ART_PHOTO.width || input.height !== ART_PHOTO.height)) throw partnerError(400, 'partners.bot.art_crop', `Crop the picture to ${ART_PHOTO.width} by ${ART_PHOTO.height}.`);
    if (!photo && (input.seconds === undefined || input.seconds > ART_VIDEO.maxSeconds)) throw partnerError(400, 'partners.bot.art_length', `A video is ${ART_VIDEO.maxSeconds} seconds at most.`);
    if (!ctx.container.has(PARTNER_BOT_ART)) throw partnerError(409, 'partners.bot.no_storage', 'The app keeps no uploads: pick the automatic art or a brand art.');
    const ttl = ctx.get(PARTNER_BOTS_CONFIG).artUploadTtlS;
    const key = `${artPrefix(partner.id)}${randomUUID()}.${photo ? input.contentType.split('/')[1] : 'mp4'}`;
    const url = await ctx.get(PARTNER_BOT_ART).presign(key, { method: 'PUT', expiresIn: ttl, contentType: input.contentType });
    const expiresAt = new Date(ctx.get(CLOCK).now() + ttl * 1_000).toISOString();
    return { url, expiresAt, art: { kind: 'upload' as const, key, media: input.media, bytes: input.bytes } };
  },
});

export const listBrandArts = twin({
  id: 'bots.brand_arts',
  summary: 'The brand arts of the product that a bot may take as its welcome art',
  output: z.object({ rows: z.array(z.object({ key: z.string(), title: z.string(), imageUrl: z.string() })) }),
  handle({ ctx }) {
    return { rows: ctx.get(PARTNER_BRAND_ARTS).list() };
  },
});

const termsSchema = z.object({ enabled: z.boolean(), maxBots: z.number().int().nullable(), defaultMax: z.number().int() });

export const getBotTerms = twin({
  id: 'bots.terms.get',
  summary: 'The bots switch and the bot cap of the partner',
  output: termsSchema,
  async handle({ ctx, scope }) {
    return ctx.get(PARTNER_BOTS).terms(await partnerRow(ctx, scope));
  },
});

export const putBotTerms = twin({
  id: 'bots.terms.put',
  method: 'PUT',
  summary: 'Set the bots switch and the bot cap; an operator only',
  input: z.object({ enabled: z.boolean(), maxBots: z.number().int().min(0).max(100).nullable() }),
  output: termsSchema,
  async handle({ ctx, scope, input }) {
    if (!scope.operatorView) throw partnerError(403, 'partners.twin.operator_only', 'Only an operator sets the bot terms.');
    const partner = await partnerRow(ctx, scope);
    await ctx.get(PARTNER_BOTS).setTerms(partner, input, granterOf(scope).actor);
    return ctx.get(PARTNER_BOTS).terms(await partnerRow(ctx, scope));
  },
});

/** Mounts the bot routes. The partner routes need the bots switch; the terms answer the operator with the switch off too. */
export function mountBotTwins(t: TwinBuilder): void {
  const read = { leaf: 'links.read', operator: 'partners.read', feature: 'bots' };
  const write = { leaf: 'links.write', operator: 'partners.bots', feature: 'bots' };
  t.mountTwin('/bots', listBots, read);
  t.mountTwin('/bots', requestBot, write);
  t.mountTwin('/bots/username', checkBotUsername, write);
  t.mountTwin('/bots/art', uploadBotArt, write);
  t.mountTwin('/bots/brand-arts', listBrandArts, read);
  t.mountTwin('/bots/terms', getBotTerms, { leaf: 'links.read', operator: 'partners.read' });
  t.mountTwin('/bots/terms', putBotTerms, { leaf: 'links.write', operator: 'partners.write' });
  t.mountTwin('/bots/:id', getBot, read);
  t.mountTwin('/bots/:id', editBot, write);
  t.mountTwin('/bots/:id', deleteBot, write);
  t.mountTwin('/bots/:id/checklist', botChecklist, read);
  t.mountTwin('/bots/:id/links', addBotLink, write);
}

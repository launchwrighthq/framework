// The twin routes of the broadcast composer: its options, the live count of an audience, the
// preview of the words in each locale, the translation draft, the upload of its picture and the
// templates of the partner.
import { randomUUID } from 'node:crypto';
import { twinEndpoints } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { type PartnerOrg, partnerRow, scopeActor } from '../partner/services/kind.mts';
import { links, partnerBots, type PartnerBroadcastTemplateRow } from '../schema.mts';
import { BROADCAST_ART, broadcastArtPrefix, PARTNER_BROADCAST_ART } from '../services/broadcasts-art.mts';
import { BROADCAST_ART_SOURCES, BROADCAST_DESTINATIONS } from '../services/broadcasts-registries.mts';
import { audienceFields, BROADCAST_CHANNELS, draftSchema, FORBIDDEN_CRITERIA } from '../services/broadcasts-rules.mts';
import { PARTNER_BROADCAST_TEMPLATES, PARTNER_BROADCASTS } from '../services/broadcasts-setup.mts';
import { partnerError } from '../services/errors.mts';
import { OFFER_KINDS } from '../services/registries-tokens.mts';
import { partnerOnly } from './broadcasts.mts';
import { optionsSchema, previewSchema, quotaOf, templateSchema } from './broadcasts-schema.mts';

const twin = twinEndpoints<PartnerOrg>();

const EXTENSIONS: Record<(typeof BROADCAST_ART.types)[number], string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export const uploadBroadcastArt = twin({
  id: 'broadcasts.art',
  method: 'POST',
  summary: 'An upload address for the picture of a broadcast: JPEG, PNG or WebP up to 5 MB',
  description: 'PUT the file to `uploadUrl` with its content type, then put `url` in the art of the draft as `{ kind: "upload", url }`.',
  input: z.object({ contentType: z.string().max(100), bytes: z.number().int().min(1) }),
  output: z.object({ uploadUrl: z.string(), expiresAt: z.string(), url: z.string() }),
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    const type = BROADCAST_ART.types.find((t) => t === input.contentType);
    if (type === undefined) throw partnerError(400, 'partners.broadcast.art_type', `The picture is one of ${BROADCAST_ART.types.join(', ')}.`, { contentType: input.contentType });
    if (input.bytes > BROADCAST_ART.maxBytes) throw partnerError(400, 'partners.broadcast.art_size', `The picture is ${BROADCAST_ART.maxBytes / 1024 / 1024} MB at most.`, { bytes: input.bytes });
    if (!ctx.container.has(PARTNER_BROADCAST_ART)) throw partnerError(409, 'partners.broadcast.no_storage', 'The app keeps no uploads: give a picture address or pick an art of the product.');
    const partner = await partnerRow(ctx, scope);
    const store = ctx.get(PARTNER_BROADCAST_ART);
    const key = `${broadcastArtPrefix(partner.id)}${randomUUID()}.${EXTENSIONS[type]}`;
    const uploadUrl = await store.presign(key, { method: 'PUT', expiresIn: BROADCAST_ART.uploadTtlS, contentType: type });
    return { uploadUrl, expiresAt: new Date(ctx.get(CLOCK).now() + BROADCAST_ART.uploadTtlS * 1_000).toISOString(), url: store.publicUrl(key) };
  },
});

export const broadcastOptions = twin({
  id: 'broadcasts.options',
  summary: 'The choices of the composer: channels, criteria, markup tokens, destinations, art, offers, bots, links and the daily cap',
  output: optionsSchema,
  async handle({ ctx, scope }) {
    const partner = await partnerRow(ctx, scope);
    const ports = ctx.get(PARTNER_BROADCASTS).ports();
    const db = ctx.get(DB);
    const [bots, own] = await Promise.all([
      db.select({ id: partnerBots.id, name: partnerBots.name, username: partnerBots.username }).from(partnerBots).where(and(eq(partnerBots.partnerId, partner.id), eq(partnerBots.state, 'active'))).orderBy(asc(partnerBots.name)),
      db.select({ id: links.id, code: links.code, name: links.name }).from(links).where(and(eq(links.partnerId, partner.id), isNull(links.archivedAt))).orderBy(asc(links.code)),
    ]);
    return {
      channels: BROADCAST_CHANNELS.filter((c) => ports.campaigns.channels.includes(c)),
      criteria: ports.criteria.list().filter((c) => !FORBIDDEN_CRITERIA.includes(c.key)),
      tokens: ports.markup?.list() ?? [],
      destinations: ctx.get(BROADCAST_DESTINATIONS).list().map((d) => ({ name: d.name, label: d.label })),
      art: ctx.get(BROADCAST_ART_SOURCES).list().map((a) => ({ name: a.name, label: a.label, keyed: a.keyed === true })),
      offers: partner.house ? [] : ctx.get(OFFER_KINDS).list().map((o) => ({ name: o.name, label: o.label, fields: z.toJSONSchema(o.fields, { unrepresentable: 'any' }) })),
      bots,
      links: own,
      quota: await quotaOf(ctx, partner),
      upload: ctx.container.has(PARTNER_BROADCAST_ART),
      translate: ports.translator !== undefined,
    };
  },
});

export const countAudience = twin({
  id: 'broadcasts.audience',
  method: 'POST',
  summary: 'Count the users of the partner that an audience reaches now',
  input: audienceFields,
  output: z.object({ count: z.number().int() }),
  async handle({ ctx, scope, input }) {
    return { count: await ctx.get(PARTNER_BROADCASTS).count(await partnerRow(ctx, scope), input) };
  },
});

export const previewBroadcast = twin({
  id: 'broadcasts.preview',
  method: 'POST',
  summary: 'Preview a draft: its message in each locale with the examples of the markup tokens, the picture, the button and the live count',
  input: draftSchema,
  output: previewSchema,
  async handle({ ctx, scope, input }) {
    const partner = await partnerRow(ctx, scope);
    const service = ctx.get(PARTNER_BROADCASTS);
    const checked = await service.check(partner, input);
    const markup = service.ports().markup;
    const messages = Object.fromEntries(
      Object.entries(checked.words.byLocale).map(([locale, m]) => {
        const shown = markup === undefined ? m : markup.example(m);
        return [locale, { ...(shown.title !== undefined ? { title: shown.title } : {}), text: shown.text, ...(shown.image !== undefined ? { image: shown.image } : {}), ...(shown.action !== undefined ? { button: shown.action } : {}) }];
      }),
    );
    return { channel: checked.draft.channel, fallback: checked.words.fallback, messages, count: await service.count(partner, input) };
  },
});

const wordsInput = z.object({ title: z.string().trim().min(1).max(120).optional(), body: z.string().trim().min(1).max(4000), buttonLabel: z.string().trim().min(1).max(24).optional() });

export const translateBroadcast = twin({
  id: 'broadcasts.translate',
  method: 'POST',
  summary: 'Draft the words of a broadcast in other locales; the partner reads and edits each draft',
  input: z.object({ from: z.string().min(2).max(35), to: z.array(z.string().min(2).max(35)).min(1).max(10), words: wordsInput }),
  output: z.object({ translations: z.record(z.string(), wordsInput) }),
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    const translator = ctx.get(PARTNER_BROADCASTS).ports().translator;
    if (translator === undefined) throw partnerError(501, 'partners.broadcast.translate_unavailable', 'Translation needs the llm module or a translator of broadcasts.');
    const { words } = input;
    const action = words.buttonLabel === undefined ? {} : { action: { label: words.buttonLabel, url: '/' } };
    const drafts = await translator.translate({ ...(words.title !== undefined ? { title: words.title } : {}), text: words.body, ...action }, input.from, input.to);
    const translations = Object.fromEntries(
      Object.entries(drafts).map(([locale, m]) => [locale, { ...(m.title !== undefined ? { title: m.title } : {}), body: m.text, ...(m.action !== undefined ? { buttonLabel: m.action.label } : {}) }]),
    );
    return { translations };
  },
});

const templateOf = (row: PartnerBroadcastTemplateRow) => ({ id: row.id, name: row.name, draft: draftSchema.parse(row.draft), createdAt: row.createdAt.toISOString() });

export const listTemplates = twin({
  id: 'broadcasts.templates.list',
  summary: 'The saved drafts of the partner',
  output: z.object({ rows: z.array(templateSchema) }),
  async handle({ ctx, scope }) {
    return { rows: (await ctx.get(PARTNER_BROADCAST_TEMPLATES).list(scope.org)).map(templateOf) };
  },
});

export const saveTemplate = twin({
  id: 'broadcasts.templates.save',
  method: 'POST',
  summary: 'Save a checked draft under a name',
  input: z.object({ name: z.string().trim().min(1).max(60), draft: draftSchema }),
  output: templateSchema,
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    const partner = await partnerRow(ctx, scope);
    const { draft } = await ctx.get(PARTNER_BROADCASTS).check(partner, input.draft);
    return templateOf(await ctx.get(PARTNER_BROADCAST_TEMPLATES).save(partner, input.name, draft, scopeActor(scope)));
  },
});

export const removeTemplate = twin({
  id: 'broadcasts.templates.remove',
  method: 'DELETE',
  summary: 'Delete a saved draft',
  input: z.object({ id: z.uuid() }),
  output: z.object({ ok: z.literal(true) }),
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    await ctx.get(PARTNER_BROADCAST_TEMPLATES).remove(scope.org, input.id);
    return { ok: true as const };
  },
});

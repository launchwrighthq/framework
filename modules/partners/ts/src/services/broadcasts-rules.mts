// The rules of a partner broadcast: the draft that the composer sends, its checks against the
// partner and the product registries, the words of `broadcasts` that it makes, and the scope that
// keeps every send inside the users of the partner.
import { users } from '@launchwrighthq/auth/schema';
import { asTenant, type Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { type BroadcastDraft, botReaders, links, partnerBots, type PartnerRow, partners } from '../schema.mts';
import type { BroadcastArtSource, BroadcastAudience, BroadcastDestination, BroadcastMessage, BroadcastWords, PartnerScopeDef } from './broadcasts-registries.mts';
import { partnerError } from './errors.mts';
import type { OfferKind } from './registries.mts';

/** The scope key of a partner campaign in `broadcasts`. */
export const PARTNER_SCOPE_KEY = 'partners.partner';
/** The channels of the composer. Each must also be in config `broadcasts.channels`. */
export const BROADCAST_CHANNELS = ['telegram', 'webpush'] as const;
/** The criteria of `broadcasts` that a partner may not set: they reach past its tenant or read operator roles. */
export const FORBIDDEN_CRITERIA: readonly string[] = ['tenants', 'roles'];
/** The broadcast requests of a partner per UTC day when its row names no cap. */
export const BROADCASTS_PER_DAY = 2;

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const title = z.string().trim().min(1).max(120).optional();
const body = z.string().trim().min(1).max(4000);
const label = z.string().trim().min(1).max(24);

export const draftSchema = z.object({
  channel: z.enum(BROADCAST_CHANNELS),
  locale: z.string().regex(LOCALE).default('en'),
  title,
  body,
  translations: z.record(z.string().regex(LOCALE), z.object({ title, body, buttonLabel: label.optional() })).optional(),
  art: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('upload'), url: z.url({ protocol: /^https$/ }).max(2048) }),
      z.object({ kind: z.literal('source'), source: z.string().min(1).max(64), key: z.string().min(1).max(200).optional() }),
    ])
    .optional(),
  button: z
    .object({ label, destination: z.string().min(1).max(64).optional(), url: z.string().min(1).max(2048).optional() })
    .refine((b) => (b.destination === undefined) !== (b.url === undefined), { message: 'a button needs a destination or an address, not both' })
    .optional(),
  offer: z.object({ kind: z.string().min(1).max(64), fields: z.record(z.string(), z.unknown()).default({}) }).optional(),
  criteria: z.record(z.string(), z.unknown()).default({}),
  links: z.array(z.uuid()).min(1).max(50).optional(),
  bot: z.uuid().optional(),
  sendAt: z.iso.datetime({ offset: true }).optional(),
});
export type DraftInput = z.input<typeof draftSchema>;

/** The audience fields of a draft: what the live count reads. */
export const audienceFields = draftSchema.pick({ channel: true, criteria: true, links: true, bot: true });
export type AudienceInput = z.input<typeof audienceFields>;

/** The value of the partner scope: the partner, and optionally its links or one of its bots. */
export const scopeValue = z.object({ partnerId: z.uuid(), links: z.array(z.uuid()).optional(), bot: z.uuid().optional() });
export type ScopeValue = z.infer<typeof scopeValue>;

/** The users of a partner: a claim through one of its links that is not rejected. */
function partnerUsers(v: ScopeValue): SQL {
  const only = v.links === undefined ? sql`` : sql` and ${inArray(links.id, v.links)}`;
  return sql`${users.id} in (select ${claims.inviteeId} from ${claims} join ${links} on ${links.id} = ${claims.partnerLinkId} where ${links.partnerId} = ${v.partnerId} and ${claims.state} <> 'rejected'${only})`;
}

/** The readers of a bot who have an account and did not block it. */
const botUsers = (bot: string): SQL =>
  sql`${users.id} in (select ${botReaders.userId} from ${botReaders} where ${botReaders.botId} = ${bot} and ${botReaders.userId} is not null and ${botReaders.blockedAt} is null)`;

/** The bot of a partner that may send: active, with a lease. Null otherwise. */
export async function liveBot(db: Db, partnerId: string, botId: string): Promise<{ id: string; leaseId: string; username: string | null } | null> {
  const [row] = await db
    .select({ id: partnerBots.id, leaseId: partnerBots.leaseId, username: partnerBots.username })
    .from(partnerBots)
    .where(and(eq(partnerBots.id, botId), eq(partnerBots.partnerId, partnerId), eq(partnerBots.state, 'active')));
  return row === undefined || row.leaseId === null ? null : { id: row.id, leaseId: row.leaseId, username: row.username };
}

/**
 * The scope of `broadcasts` for partner campaigns. A page job asks `live` first: a partner that is
 * no longer active, has broadcasts off, or lost the bot of the campaign ends the send.
 */
export const partnerScope: PartnerScopeDef<ScopeValue> = {
  key: PARTNER_SCOPE_KEY,
  label: 'The users of one partner',
  schema: scopeValue,
  where: (v) => (v.bot === undefined ? partnerUsers(v) : (and(partnerUsers(v), botUsers(v.bot)) as SQL)),
  async live(v, { db }) {
    const [row] = await db.select({ status: partners.status, on: partners.broadcastsEnabled }).from(partners).where(eq(partners.id, v.partnerId));
    if (row === undefined || row.status !== 'active' || !row.on) return false;
    return v.bot === undefined || (await liveBot(db, v.partnerId, v.bot)) !== null;
  },
};

/** The audience of a draft: its criteria inside the partner scope. */
export function audienceOf(partnerId: string, draft: Pick<BroadcastDraft, 'criteria' | 'links' | 'bot'>): BroadcastAudience {
  const value: ScopeValue = { partnerId, ...(draft.links !== undefined ? { links: draft.links } : {}), ...(draft.bot !== undefined ? { bot: draft.bot } : {}) };
  return { criteria: draft.criteria, scope: { key: PARTNER_SCOPE_KEY, value } };
}

/** What the checks of a draft resolved: the picture, the button address and the sender. */
export interface Resolved {
  image: string | null;
  url: string | null;
  /** The lease of the bot that sends, or null for the channel default. */
  sender: string | null;
}

export interface RuleDeps {
  db: Db;
  channels: readonly string[];
  destinations: NamedRegistry<BroadcastDestination>;
  art: NamedRegistry<BroadcastArtSource>;
  offers: NamedRegistry<OfferKind>;
}

const SAFE_URL = /^(https?:\/\/[^\s]+|\/(?!\/)[^\s]*)$/;
const refuse = (what: string, message: string, context: Record<string, unknown> = {}) => partnerError(400, `partners.broadcast.${what}`, message, context);

/** Checks the channel, the criteria, the links and the bot of a draft against the partner. Gives the sender. */
export async function checkAudience(deps: RuleDeps, partner: PartnerRow, draft: Pick<BroadcastDraft, 'channel' | 'criteria' | 'links' | 'bot'>): Promise<string | null> {
  if (!deps.channels.includes(draft.channel)) throw refuse('channel', `Channel ${draft.channel} is not in broadcasts.channels.`, { channel: draft.channel });
  const forbidden = Object.keys(draft.criteria).filter((k) => FORBIDDEN_CRITERIA.includes(k));
  if (forbidden.length > 0) throw refuse('criterion', `A partner cannot set the criteria ${forbidden.join(', ')}.`, { criteria: forbidden });
  if (draft.links !== undefined) {
    const own = await deps.db.select({ id: links.id }).from(links).where(and(eq(links.partnerId, partner.id), inArray(links.id, draft.links)));
    if (own.length !== new Set(draft.links).size) throw refuse('link', 'A link of the audience is not a link of this partner.');
  }
  if (draft.bot === undefined) return null;
  if (draft.channel !== 'telegram') throw refuse('bot', 'A send through a bot goes on the telegram channel.');
  const bot = await liveBot(deps.db, partner.id, draft.bot);
  if (bot === null) throw refuse('bot', 'The bot is not an active bot of this partner.', { bot: draft.bot });
  return bot.leaseId;
}

/** The picture of the art of a draft, or null. */
async function imageOf(deps: RuleDeps, partner: PartnerRow, draft: BroadcastDraft): Promise<string | null> {
  if (draft.art === undefined) return null;
  if (draft.art.kind === 'upload') return draft.art.url;
  const source = deps.art.find(draft.art.source);
  if (source === undefined) throw refuse('art', `No art source ${draft.art.source}.`, { source: draft.art.source });
  const key = draft.art.key ?? null;
  const url = await asTenant(partner.tenantId, () => source.resolve({ db: deps.db, tenantId: partner.tenantId, partnerId: partner.id }, key));
  if (url === null || !/^https?:\/\//.test(url)) throw refuse('art', `Art source ${source.name} has no picture for this key.`, { source: source.name });
  return url;
}

/** The offer of a draft, checked against the offer kinds and the house flag of the partner. */
function checkOffer(deps: RuleDeps, partner: PartnerRow, draft: BroadcastDraft): BroadcastDraft['offer'] | null {
  if (draft.offer === undefined) return null;
  if (partner.house) throw partnerError(409, 'partners.broadcast.offer_house', 'A house partner gives no offers.');
  const kind = deps.offers.find(draft.offer.kind);
  if (kind === undefined) throw refuse('offer', `No offer kind ${draft.offer.kind}.`, { offer: draft.offer.kind });
  const fields = kind.fields.safeParse(draft.offer.fields);
  if (!fields.success) throw refuse('offer', `The fields of offer ${kind.name} are not valid.`, { offer: kind.name });
  return { kind: kind.name, fields: fields.data };
}

/** The address of the button of a draft, or null. */
async function urlOf(deps: RuleDeps, partner: PartnerRow, draft: BroadcastDraft, offer: BroadcastDraft['offer'] | null): Promise<string | null> {
  const button = draft.button;
  if (button === undefined) return null;
  let url = button.url ?? null;
  if (button.destination !== undefined) {
    const destination = deps.destinations.find(button.destination);
    if (destination === undefined) throw refuse('button', `No destination ${button.destination}.`, { destination: button.destination });
    url = await asTenant(partner.tenantId, () => destination.url({ db: deps.db, tenantId: partner.tenantId, partnerId: partner.id, offer: offer ?? null }));
  }
  if (url === null || !SAFE_URL.test(url)) throw refuse('button', 'The button needs an http or https address or a path such as /shop.');
  return url;
}

/** Checks a draft for a partner and resolves its picture, its button and its sender. */
export async function checkDraft(deps: RuleDeps, partner: PartnerRow, draft: BroadcastDraft): Promise<Resolved> {
  const sender = await checkAudience(deps, partner, draft);
  const offer = checkOffer(deps, partner, draft);
  return { image: await imageOf(deps, partner, draft), url: await urlOf(deps, partner, draft, offer), sender };
}

function localeMessage(draft: BroadcastDraft, resolved: Resolved, words: { title?: string | undefined; body: string; buttonLabel?: string | undefined }): BroadcastMessage {
  const buttonLabel = words.buttonLabel ?? draft.button?.label;
  return {
    ...(words.title !== undefined ? { title: words.title } : {}),
    text: words.body,
    ...(resolved.url !== null && buttonLabel !== undefined ? { action: { label: buttonLabel, url: resolved.url } } : {}),
    ...(resolved.image !== null ? { image: resolved.image } : {}),
  };
}

/** The words of `broadcasts`: the draft in its locale and each translation. */
export function wordsOf(draft: BroadcastDraft, resolved: Resolved): BroadcastWords {
  const byLocale: Record<string, BroadcastMessage> = {};
  for (const [locale, t] of Object.entries(draft.translations ?? {})) byLocale[locale] = localeMessage(draft, resolved, t);
  byLocale[draft.locale] = localeMessage(draft, resolved, draft);
  return { fallback: draft.locale, byLocale };
}

/** The name of the campaign in the operator list of `broadcasts`. */
export function campaignName(partner: PartnerRow, draft: BroadcastDraft): string {
  const head = (draft.title ?? draft.body).replace(/\s+/g, ' ').slice(0, 60);
  return `${partner.slug}: ${head}`;
}

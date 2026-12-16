// The custom bots and broadcasts seed of the playground tests, on the fake Bot API. An operator who
// holds `partners.bots` and has a Telegram identity creates the bots in Telegram: a `managed_bot`
// update that no lease waits for fills the pool, and one that a creating lease waits for activates
// that partner bot. Each step goes through the services and the bot updates, as in production.
// A listener who opens the bot link on the web and signs up gives the bot one user.
import { identities, USERS } from '@launchwrighthq/auth';
import { AUDIT } from '@launchwrighthq/audit';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Actor, type App, type Provider, provider } from '@launchwrighthq/kernel';
import {
  type BotArt,
  type LinkRow,
  PARTNER_BOT_LEASES,
  PARTNER_BOT_LINKS,
  PARTNER_BOTS,
  PARTNER_BROADCASTS,
  PARTNER_REQUEST_QUEUE,
  PARTNERS,
  type PartnerBotRow,
  type PartnerBroadcastRow,
  type PartnerRow,
  setBroadcastTerms,
} from '@launchwrighthq/partners';
import { OUTBOX } from '@launchwrighthq/queue';
import { RBAC } from '@launchwrighthq/rbac';
import { solidPng } from '@launchwrighthq/renderer';
import { TELEGRAM, TELEGRAM_BOTS, TELEGRAM_FETCH, TELEGRAM_VAULT } from '@launchwrighthq/telegram';
import type { FakeTokenVault } from '@launchwrighthq/telegram/bots';
import { type FakeBotApi, makeUpdate } from '@launchwrighthq/telegram/testing';
import { BRAND_ARTS } from '../../apps/api/src/domain/partners/registries.mts';
import projectConfig from '../../launchwright.config.ts';
import { arrive, join } from './partners-seed.mts';
import { configWith, SYSTEM } from './playground.mts';

const TENANT = DEFAULT_TENANT_ID;
/** The manager bot of the config. */
export const MANAGER_BOT_ID = Number(projectConfig.modules.telegram.bots.manager.token.split(':')[0]);
/** The leaves of the operator who creates and reviews the bots and the broadcasts. */
const OPERATOR_LEAVES = ['partners.read', 'partners.write', 'partners.bots', 'partners.broadcasts', 'approvals.review'];

/** The project config with a token vault that can keep the tokens of managed bots. */
export function fakeVaultConfig(): Record<string, unknown> {
  return configWith((c) => {
    c.modules['telegram'] = { ...c.modules['telegram'], vault: { default: 'fake' } };
  });
}

/** The picture that a brand art address answers in the tests: a wide PNG with a colour from the length of the address. */
export function brandArtBytes(url: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(solidPng(32, 16, [url.length % 256, 90, 160, 255]));
}

/**
 * Sends every Bot API call to `fake`, answers each brand art address of the playground with a PNG of
 * `brandArtBytes`, and puts the tokens of the config bots in the fake vault at boot.
 */
export function fakeTelegram(fake: FakeBotApi): Provider {
  const arts = new Set<string>(BRAND_ARTS.map((a) => a.imageUrl));
  const fetch = async (input: string, init?: RequestInit): Promise<Response> =>
    arts.has(input) ? new Response(brandArtBytes(input), { headers: { 'content-type': 'image/png' } }) : fake.fetch(input, init);
  return provider({
    name: 'test-fake-telegram',
    requires: ['telegram'],
    register: (app) => app.instance(TELEGRAM_FETCH, fetch),
    async boot(app) {
      const vault = app.get(TELEGRAM_VAULT).driver() as FakeTokenVault;
      for (const [name, bot] of Object.entries(projectConfig.modules.telegram.bots)) await vault.store({ id: Number(bot.token.split(':')[0]), name }, bot.token);
    },
  });
}

let runs = 0;

/** The ids of one seed run: Telegram ids and usernames that no other run of the process uses. */
function idsOf(run: number) {
  const base = 7_000_000 + run * 100;
  return { operator: base + 1, pooled: base + 11, active: base + 12, readers: [base + 51, base + 52, base + 53], suffix: run.toString(36) };
}

export interface BotOperator {
  actor: Actor;
  tgUserId: number;
}

/** A new operator with the bot and broadcast leaves and a Telegram identity, as a Mini App sign-in leaves one. */
export async function botOperator(app: App, tgUserId: number): Promise<BotOperator> {
  const user = await app.get(USERS).create(TENANT, { displayName: 'Bot operator' });
  const rbac = app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: `bots-${user.id.slice(-8)}`, label: 'Bot operator', tenantId: TENANT });
  await rbac.grant(SYSTEM, role.id, OPERATOR_LEAVES);
  await rbac.assign(SYSTEM, user.id, role.id);
  await app.get(DB).insert(identities).values({ tenantId: TENANT, userId: user.id, provider: 'telegram', subject: String(tgUserId) });
  return { actor: { userId: user.id, tenantId: TENANT, via: 'session' }, tgUserId };
}

/** The `managed_bot` update of a bot that `operator` created in Telegram, through the manager bot. */
export async function createdInTelegram(app: App, operator: BotOperator, bot: { id: number; username: string }): Promise<void> {
  const manager = await app.get(TELEGRAM_BOTS).get(MANAGER_BOT_ID);
  if (manager === undefined) throw new Error(`the manager bot ${MANAGER_BOT_ID} is not in config telegram.bots`);
  await app.get(TELEGRAM).process(manager, makeUpdate.managedBot({ id: operator.tgUserId, is_bot: false, first_name: 'Operator' }, bot));
}

/** A `/start` of a reader in the Telegram bot `botId`, with `payload` after the command. */
export async function startIn(app: App, botId: number, reader: number, payload = ''): Promise<void> {
  const bot = await app.get(TELEGRAM_BOTS).get(botId);
  if (bot === undefined) throw new Error(`no active bot ${botId}`);
  const from = { id: reader, is_bot: false, first_name: `Reader ${reader}`, language_code: 'en' };
  await app.get(TELEGRAM).process(bot, makeUpdate.command('start', payload, { from, chat: { id: reader, type: 'private' } }));
}

/** Turns on the bots and broadcasts switches of a partner and gives the row after the change. */
export async function switchOn(app: App, partner: PartnerRow): Promise<PartnerRow> {
  await app.get(PARTNER_BOTS).setTerms(partner, { enabled: true, maxBots: null }, SYSTEM);
  await setBroadcastTerms(app.get(DB), { audit: () => app.get(AUDIT) }, partner, { on: true }, SYSTEM);
  const row = await app.get(PARTNERS).get(TENANT, partner.id);
  if (row === null) throw new Error(`partner ${partner.id} is gone`);
  return row;
}

/** The open request of a bot. */
async function requestOf(app: App, bot: PartnerBotRow): Promise<string> {
  const [open] = await app.get(PARTNER_BOTS).openRequests(TENANT, bot.partnerId, bot.id);
  if (open === undefined) throw new Error(`bot ${bot.id} has no open request`);
  return open.id;
}

/**
 * A partner bot from its request to an active lease: the request, the approval, the creation link
 * that the operator opens, and the `managed_bot` update of the new bot. Gives the bot row.
 */
export async function activeBot(app: App, partner: PartnerRow, owner: Actor, operator: BotOperator, bot: { id: number; username: string; name: string; art?: BotArt | null }): Promise<PartnerBotRow> {
  const bots = app.get(PARTNER_BOTS);
  const requested = await bots.request(partner, { face: { name: bot.name, welcomeText: null, welcomeButton: null, art: bot.art ?? null }, suggestedUsername: bot.username }, owner);
  await app.get(PARTNER_REQUEST_QUEUE).review(await requestOf(app, requested), 'approve', operator.actor);
  await app.get(PARTNER_BOT_LEASES).creating(TENANT, requested.id, operator.actor);
  await createdInTelegram(app, operator, { id: bot.id, username: bot.username });
  const live = await bots.get(partner.id, requested.id);
  if (live.state !== 'active') throw new Error(`bot ${bot.username} is ${live.state} after its creation, not active`);
  return live;
}

export interface SeededBots {
  partner: PartnerRow;
  operator: BotOperator;
  /** The bot that waits for review. */
  requested: PartnerBotRow;
  /** The bot that serves readers, its added link and the readers who started it. */
  active: PartnerBotRow;
  link: LinkRow;
  readers: number[];
  /** The app user who signed up through the bot link. */
  listener: string;
  /** The Telegram bot in the pool. */
  pooled: { id: number; username: string };
  /** The broadcast draft through the active bot. */
  broadcast: PartnerBroadcastRow;
}

/**
 * The bots seed of one partner: a pooled bot, a bot request, an active bot with a bot link and
 * three starts (two through the link, one bare), a listener who signs up through the link, and a
 * broadcast draft through the active bot.
 */
export async function seedBots(app: App, partner: PartnerRow, owner: Actor): Promise<SeededBots> {
  runs += 1;
  const ids = idsOf(runs);
  const on = await switchOn(app, partner);
  const operator = await botOperator(app, ids.operator);
  const pooled = { id: ids.pooled, username: `pod_pool_${ids.suffix}_bot` };
  await createdInTelegram(app, operator, pooled);
  const requested = await app
    .get(PARTNER_BOTS)
    .request(on, { face: { name: 'Night Shift', welcomeText: 'The late show starts here.', welcomeButton: 'Listen', art: null }, suggestedUsername: `night_shift_${ids.suffix}_bot`, note: 'For the late show' }, owner);
  const active = await activeBot(app, on, owner, operator, { id: ids.active, username: `morning_cast_${ids.suffix}_bot`, name: 'Morning Cast' });
  const link = await app.get(PARTNER_BOT_LINKS).create(on, active, { name: 'Show notes' }, owner);
  const [first, second, third] = ids.readers as [number, number, number];
  await startIn(app, ids.active, first, link.token);
  await startIn(app, ids.active, second, link.token);
  await startIn(app, ids.active, third);
  const listener = await join(app, await arrive(app, `https://playground.test/?ref=${link.token}`), 'Bot listener');
  while ((await app.get(OUTBOX).relay()) > 0);
  const broadcast = await app.get(PARTNER_BROADCASTS).create(on, { channel: 'telegram', body: 'A new episode is out tonight.', title: 'New episode', bot: active.id }, owner);
  return { partner: on, operator, requested, active, link, readers: ids.readers, listener, pooled, broadcast };
}

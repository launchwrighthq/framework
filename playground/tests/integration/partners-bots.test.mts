// Partner bots and partner broadcasts in the playground, on the fake Bot API: a bot request that an
// operator approves and creates in Telegram goes active through every activation step, a `/start`
// with a bot link payload records the reader once, the first Mini App launch gives the referral of
// that link, and an approved partner broadcast goes out once through the partner bot to the readers
// of that bot only.
import { randomBytes } from 'node:crypto';
import { VISITORS } from '@launchwrighthq/auth';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import {
  type BotArt,
  botReaders,
  facts,
  PARTNER_BOT_ATTRIBUTION,
  PARTNER_BOT_LINKS,
  PARTNER_BOTS,
  PARTNER_BROADCAST_REQUESTS,
  PARTNER_BROADCASTS,
  PARTNER_REQUEST_QUEUE,
  PARTNERS,
  type PartnerBotRow,
  type PartnerRow,
} from '@launchwrighthq/partners';
import { OUTBOX, QUEUE } from '@launchwrighthq/queue';
import { REFERRAL_CAPTURE } from '@launchwrighthq/referrals';
import { squareJpeg } from '@launchwrighthq/renderer';
import { claims } from '@launchwrighthq/referrals/schema';
import { TELEGRAM_MANAGED, TELEGRAM_USERS } from '@launchwrighthq/telegram';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BRAND_ARTS } from '../../apps/api/src/domain/partners/registries.mts';
import { activeBot, type BotOperator, botOperator, brandArtBytes, fakeTelegram, fakeVaultConfig, startIn, switchOn } from '../support/bots-seed.mts';
import { join } from '../support/partners-seed.mts';
import { type Booted, bootPlayground, SYSTEM } from '../support/playground.mts';

const TENANT = DEFAULT_TENANT_ID;
const fake = new FakeBotApi();
let booted: Booted;
let seq = 0;

beforeAll(async () => {
  booted = await bootPlayground({ config: fakeVaultConfig(), extra: [fakeTelegram(fake)] });
});
afterAll(async () => {
  await booted?.app.shutdown();
});
// The preset shuffles the tests, so each test starts on a fake Bot API with no recorded call.
beforeEach(() => {
  fake.reset();
});

interface Program {
  partner: PartnerRow;
  owner: Actor;
  operator: BotOperator;
}

/** A new partner with the bots and broadcasts switches on, its owner, and an operator with a Telegram identity. */
async function program(): Promise<Program> {
  seq += 1;
  const app = booted.app;
  const visitor = await app.get(VISITORS).touch(TENANT, randomBytes(32).toString('base64url'));
  const ownerId = await join(app, visitor.id, `Owner ${seq}`);
  const made = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug: `bots-${seq}-${ownerId.slice(-6)}`, name: `Bots ${seq}` }, SYSTEM);
  return { partner: await switchOn(app, made), owner: { userId: ownerId, tenantId: TENANT, via: 'session' }, operator: await botOperator(app, 8_100_000 + seq) };
}

/** Runs the queue until no job is due. */
async function drain(): Promise<void> {
  const worker = booted.app.get(QUEUE).worker({ scheduler: false, concurrency: 1 });
  for (let i = 0; i < 50 && (await worker.runOnce()) > 0; i += 1);
}

/** A reader of a Telegram bot who opens the Mini App and signs up: the app user, linked to the chat. */
async function launchAndJoin(botId: number, reader: number): Promise<string> {
  const app = booted.app;
  const given = await app.get(PARTNER_BOT_ATTRIBUTION).launch(TENANT, String(botId), { tgUserId: reader, userId: null, payload: '' });
  if (given === null) throw new Error(`the first launch of reader ${reader} gave no payload`);
  const visitor = await app.get(VISITORS).touch(TENANT, randomBytes(32).toString('base64url'));
  await app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'telegram', startParam: given.payload });
  const userId = await join(app, visitor.id, `Reader ${reader}`);
  await app.get(PARTNER_BOT_ATTRIBUTION).launch(TENANT, String(botId), { tgUserId: reader, userId, payload: '' });
  await app.get(TELEGRAM_USERS).record({ botId, tenantId: TENANT, tgUserId: reader, chatId: reader, locale: 'en' });
  await app.get(TELEGRAM_USERS).link(botId, reader, userId);
  return userId;
}

describe('partner bots', () => {
  it('activates an approved bot from its managed_bot update and records each start of a reader once', async () => {
    const { partner, owner, operator } = await program();
    const telegramId = 9_100_000 + seq;
    const bot = await activeBot(booted.app, partner, owner, operator, { id: telegramId, username: `pod_cast_${seq}_bot`, name: 'Pod Cast' });
    const lease = await booted.app.get(TELEGRAM_MANAGED).leases.get(bot.leaseId as string);
    expect(lease).toMatchObject({ state: 'active', botId: telegramId, steps: { failed: null } });
    expect(fake.calls.filter((c) => c.botId === telegramId && c.method === 'setWebhook')).toHaveLength(1);

    const link = await booted.app.get(PARTNER_BOT_LINKS).create(partner, bot, { name: 'Episode notes' }, owner);
    const reader = 6_100_000 + seq;
    await startIn(booted.app, telegramId, reader, link.token);
    await startIn(booted.app, telegramId, reader, link.token);
    const started = await booted.app.get(DB).select().from(facts).where(and(eq(facts.partnerId, partner.id), eq(facts.kind, 'bot.started')));
    expect(started.map((f) => f.linkId)).toEqual([link.id]);
    const [row] = await booted.app.get(DB).select().from(botReaders).where(eq(botReaders.botId, bot.id));
    expect(row).toMatchObject({ tgUserId: String(reader), linkId: link.id });
    // The welcome card answers each start in the chat of the reader.
    expect(fake.calls.filter((c) => c.botId === telegramId && c.method === 'sendMessage').map((c) => c.params['chat_id'])).toEqual([reader, reader]);
  });

  it('gives the referral of the bot link to the reader at the first Mini App launch', async () => {
    const { partner, owner, operator } = await program();
    const telegramId = 9_200_000 + seq;
    const bot = await activeBot(booted.app, partner, owner, operator, { id: telegramId, username: `pod_talk_${seq}_bot`, name: 'Pod Talk' });
    const link = await booted.app.get(PARTNER_BOT_LINKS).create(partner, bot, { name: 'Show page' }, owner);
    const reader = 6_200_000 + seq;
    await startIn(booted.app, telegramId, reader, link.token);
    const userId = await launchAndJoin(telegramId, reader);
    const [claim] = await booted.app.get(DB).select().from(claims).where(eq(claims.inviteeId, userId));
    expect(claim?.partnerLinkId).toBe(link.id);
    const [row] = await booted.app.get(DB).select().from(botReaders).where(eq(botReaders.botId, bot.id));
    expect(row?.userId).toBe(userId);
  });
});

/** A partner edit of the art of a live bot, approved by the operator, with the listeners of the approval run. */
async function approvedArt(p: Program, bot: PartnerBotRow, art: BotArt | null): Promise<void> {
  const app = booted.app;
  const { requestId } = await app.get(PARTNER_BOTS).edit(p.partner, bot.id, { face: { name: bot.name, welcomeText: null, welcomeButton: null, art } }, p.owner);
  await app.get(PARTNER_REQUEST_QUEUE).review(requestId as string, 'approve', p.operator.actor);
  while ((await app.get(OUTBOX).relay()) > 0);
}

/** The photo that the fake Bot API records for a PNG brand art: the square JPEG of `renderer`. */
async function photoOf(url: string) {
  const jpeg = await squareJpeg(brandArtBytes(url));
  return { type: 'static', file: { filename: 'profile.jpg', size: jpeg.byteLength, type: 'image/jpeg' } };
}

describe('partner bot profile photo', () => {
  it('sets the PNG welcome art as a square JPEG photo at activation, again after an approved edit, and removes it when the art goes', async () => {
    const p = await program();
    const telegramId = 9_500_000 + seq;
    const [night, road] = BRAND_ARTS;
    const bot = await activeBot(booted.app, p.partner, p.owner, p.operator, { id: telegramId, username: `pod_art_${seq}_bot`, name: 'Pod Art', art: { kind: 'brand', key: night.key } });
    // The photo goes through the token of the leased bot, so the fake records it under that bot id.
    expect(fake.profilePhotoOf(telegramId)).toEqual(await photoOf(night.imageUrl));
    const lease = await booted.app.get(TELEGRAM_MANAGED).leases.get(bot.leaseId as string);
    expect(lease?.steps).toMatchObject({ failed: null, photo: null });

    await approvedArt(p, bot, { kind: 'brand', key: road.key });
    expect(fake.profilePhotoOf(telegramId)).toEqual(await photoOf(road.imageUrl));

    await approvedArt(p, bot, null);
    expect(fake.profilePhotoOf(telegramId)).toBeUndefined();
    expect(fake.calls.filter((c) => c.botId === telegramId && c.method === 'removeMyProfilePhoto')).toHaveLength(1);
  });
});

describe('partner broadcasts', () => {
  it('sends an approved broadcast once through the partner bot to the readers of that bot only', async () => {
    const { partner, owner, operator } = await program();
    const telegramId = 9_300_000 + seq;
    const bot = await activeBot(booted.app, partner, owner, operator, { id: telegramId, username: `pod_news_${seq}_bot`, name: 'Pod News' });
    const reader = 6_300_000 + seq;
    await startIn(booted.app, telegramId, reader);
    await launchAndJoin(telegramId, reader);
    // A reader of another partner's bot, linked to the same Telegram bot table, stays out of the audience.
    const other = await program();
    const otherId = 9_400_000 + seq;
    await activeBot(booted.app, other.partner, other.owner, other.operator, { id: otherId, username: `pod_else_${seq}_bot`, name: 'Pod Else' });
    const stranger = 6_400_000 + seq;
    await startIn(booted.app, otherId, stranger);
    await launchAndJoin(otherId, stranger);

    const app = booted.app;
    const draft = await app.get(PARTNER_BROADCASTS).create(partner, { channel: 'telegram', title: 'New episode', body: 'Episode 12 is out.', bot: bot.id }, owner);
    const asked = await app.get(PARTNER_BROADCAST_REQUESTS).request(partner, draft.id, owner);
    fake.reset();
    await app.get(PARTNER_REQUEST_QUEUE).review(asked.requestId as string, 'approve', operator.actor);
    await drain();
    await drain();
    const sent = fake.calls.filter((c) => c.method === 'sendMessage');
    expect(sent.map((c) => [c.botId, c.params['chat_id']])).toEqual([[telegramId, reader]]);
    expect(String(sent[0]?.params['text'])).toContain('Episode 12 is out.');
  });
});

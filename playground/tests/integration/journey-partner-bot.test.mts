// A reader opens the address of a link in a partner bot, starts the bot and signs up in the Mini App
// that the bot opens. The start and the sign-up both belong to that link of the bot.
import { generateKeyPairSync, sign } from 'node:crypto';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { buildHonoApp } from '@launchwrighthq/http';
import { facts, PARTNER_BOT_LINKS } from '@launchwrighthq/partners';
import { partnerBotLaunchRoutes } from '@launchwrighthq/partners/telegram';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activeBot, botOperator, fakeTelegram, startIn, switchOn } from '../support/bots-seed.mts';
import { APP_ORIGIN, Browser, type Journey, startJourney } from '../support/journey.mts';

const BOT = { id: 7_900_001, username: 'journey_cast_bot', name: 'Journey Cast' };
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KEY = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');

let j: Journey;
let launches: ReturnType<typeof buildHonoApp>;
let link: { id: string; url: string };
let defaultLink: { id: string; url: string };
beforeAll(async () => {
  j = await startJourney({
    extra: [fakeTelegram(new FakeBotApi())],
    config: (c) => {
      c.modules['telegram'] = { ...c.modules['telegram'], vault: { default: 'fake' } };
      const { drivers } = (c.modules['auth'] as { methods: { drivers: Record<string, Record<string, unknown>> } }).methods;
      drivers['telegram-initdata'] = { ...drivers['telegram-initdata'], signatureKey: KEY };
    },
  });
  launches = buildHonoApp(j.app, [partnerBotLaunchRoutes({ publicKey: KEY })]);
  const session = await j.openPartner(await j.signUp('bot-owner'), 'bots', { model: 'share', shareBp: 2_000, currency: 'USD' });
  const actor = { userId: session.userId, tenantId: DEFAULT_TENANT_ID, via: 'session' as const };
  const partner = await switchOn(j.app, await j.partnerOf(session));
  const bot = await activeBot(j.app, partner, actor, await botOperator(j.app, 7_900_000), BOT);
  const { id } = await j.app.get(PARTNER_BOT_LINKS).create(partner, bot, { name: 'Show notes' }, actor);
  const { rows } = await j.partner('/links', session);
  const face = (linkId: string | null, kind: string) => {
    const row = rows.find((r: { id: string }) => r.id === linkId);
    return { id: row.id, url: row.faces.find((f: { kind: string }) => f.kind === kind).url };
  };
  link = face(id, 'bot');
  defaultLink = face(bot.linkId, 'botBare');
});
afterAll(async () => j?.app.shutdown());

/** Telegram's third-party signature of a launch through the bot. */
function signedLaunch(reader: number): string {
  const fields = j.launchFields(reader, `Reader ${reader}`);
  const check = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const signature = sign(null, Buffer.from(`${BOT.id}:WebAppData\n${check}`), privateKey).toString('base64url');
  return new URLSearchParams({ ...fields, signature, hash: 'f'.repeat(64) }).toString();
}

/** Opens a bot address, presses Start, opens the Mini App from the bot and signs up there. */
async function signUpThrough(address: string, reader: number): Promise<string> {
  await startIn(j.app, BOT.id, reader, new URL(address).searchParams.get('start') ?? '');
  const browser = new Browser();
  const initData = signedLaunch(reader);
  const launch = async (): Promise<void> => {
    const res = await launches.request(`${APP_ORIGIN}/v1/partners/bot-launch`, {
      method: 'POST',
      headers: { ...browser.headers(), 'content-type': 'application/json' },
      body: JSON.stringify({ bot: String(BOT.id), initData }),
    });
    if (!res.ok) throw new Error(`the launch answered ${res.status}: ${await res.text()}`);
    browser.take(res);
  };
  await launch();
  const { userId } = await j.ask('/account/auth/telegram/initdata', browser, { json: { initData, bot: String(BOT.id) } });
  // The app posts the launch again after the sign-in, which gives the start its user.
  await launch();
  return userId;
}

/** The kind and the link of each fact of a user, by kind. */
const factsOf = async (userId: string): Promise<Array<[string, string | null]>> =>
  (await j.db.select({ kind: facts.kind, linkId: facts.linkId }).from(facts).where(eq(facts.userId, userId)).orderBy(facts.kind)).map((f) => [f.kind, f.linkId]);

describe('a reader of a partner bot', () => {
  it('belongs to the link whose address opened the bot', async () => {
    expect(await factsOf(await signUpThrough(link.url, 91_301))).toEqual([
      ['bot.started', link.id],
      ['user.registered', link.id],
    ]);
  });

  it('belongs to the default link of the bot after the bare address', async () => {
    expect(await factsOf(await signUpThrough(defaultLink.url, 91_302))).toEqual([
      ['bot.started', defaultLink.id],
      ['user.registered', defaultLink.id],
    ]);
  });
});

// Test helpers of @launchwrighthq/telegram, exported as "@launchwrighthq/telegram/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { FakeBotApi as QaFakeBotApi } from '@launchwrighthq/qa-engine/telegram-fake';
import { inbound } from '@launchwrighthq/queue';
import { signInitData } from '../miniapp/services/init-data.mts';
import { telegramTables } from '../schema.mts';

export { type ContractClock, rateGateContract, sessionContract, stateContract, vaultContract } from './contracts.mts';
export {
  type FakeAnswer,
  type FakeLinkCall,
  type FakeLinks,
  fakeLinks,
  type FakeLinkScript,
  type FakeSignIn,
  fakeSignIn,
  fakeTelegramLink,
  type FakeTelegramLink,
  telegramRefusal,
} from './fake-link.mts';
// The fake Telegram server with the `/__tg` chat page and the update factories live in the QA
// library. This entry keeps their names.
export {
  FAKE_API_URL,
  type FakeFile,
  type FakeTelegram,
  type FakeTelegramBot,
  type FakeTelegramOptions,
  type FakeTelegramPersona,
  type FakeWebhook,
  makeUpdate,
  type RecordedCall,
  type ScriptedFailure,
  serveFakeTelegram,
  TEST_USER,
} from '@launchwrighthq/qa-engine/telegram-fake';

/**
 * The request with a multipart body of bytes parsed into a `FormData`, which the fake Bot API of
 * the QA library reads. Any other request passes unchanged.
 */
async function withParsedForm(input: string, init: RequestInit | undefined): Promise<RequestInit | undefined> {
  const type = new Headers(init?.headers).get('content-type') ?? '';
  if (!(init?.body instanceof Uint8Array) || !type.startsWith('multipart/form-data')) return init;
  const form = await new Request(input, { method: 'POST', headers: { 'content-type': type }, body: init.body }).formData();
  const headers = new Headers(init.headers);
  headers.delete('content-type');
  return { ...init, headers, body: form };
}

/** The file of a multipart part as the fake Bot API records it. */
export interface FakeUpload {
  filename: string;
  size: number;
  type: string;
}

/**
 * The fake Bot API of the QA library. Its `fetch` also reads the multipart bytes that `BotApi`
 * sends, and `profilePhotoOf` reads the profile photo of a bot from the recorded calls.
 */
export class FakeBotApi extends QaFakeBotApi {
  constructor(apiUrl?: string) {
    super(apiUrl);
    const inner = this.fetch;
    Object.defineProperty(this, 'fetch', { enumerable: true, value: async (input: string, init?: RequestInit) => inner(input, await withParsedForm(input, init)) });
  }

  /**
   * The profile photo of bot `botId` after its last recorded `setMyProfilePhoto` or
   * `removeMyProfilePhoto`: its type and the uploaded file. Undefined after a removal or with no call.
   */
  profilePhotoOf(botId: number): { type: string; file: FakeUpload } | undefined {
    const last = this.calls.filter((c) => c.botId === botId && (c.method === 'setMyProfilePhoto' || c.method === 'removeMyProfilePhoto')).at(-1);
    if (last?.method !== 'setMyProfilePhoto') return undefined;
    const photo = last.params['photo'] as { type: string };
    return { type: photo.type, file: last.params['profile_photo'] as FakeUpload };
  }
}

/** Signs Mini App `initData` fields with a bot token, as Telegram does. */
export const signInitDataForTest = signInitData;

/** The tables of the module and the `queue_inbound` table of the update dedupe. */
export const telegramTestTables = [...telegramTables, inbound];

export async function createTelegramTables(db: Db): Promise<void> {
  await createTables(db, telegramTestTables);
}

/** An in-memory PGlite Db with the tables. Close it after the test. */
export function createTelegramTestDb(): Promise<Db> {
  return createTestDb(telegramTestTables);
}

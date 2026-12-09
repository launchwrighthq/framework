// Test helpers of @launchwrighthq/telegram, exported as "@launchwrighthq/telegram/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { FakeBotApi as QaFakeBotApi } from '@launchwrighthq/qa-engine/telegram-fake';
import { inbound } from '@launchwrighthq/queue';
import { signInitData } from '../miniapp/services/init-data.mts';
import { telegramTables } from '../schema.mts';

export { type ContractClock, rateGateContract, sessionContract, stateContract, vaultContract } from './contracts.mts';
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

/** The fake Bot API of the QA library. Its `fetch` also reads the multipart bytes that `BotApi` sends. */
export class FakeBotApi extends QaFakeBotApi {
  constructor(apiUrl?: string) {
    super(apiUrl);
    const inner = this.fetch;
    Object.defineProperty(this, 'fetch', { enumerable: true, value: async (input: string, init?: RequestInit) => inner(input, await withParsedForm(input, init)) });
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

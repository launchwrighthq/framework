// Test helpers of @launchwrighthq/telegram, exported as "@launchwrighthq/telegram/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { inbound } from '@launchwrighthq/queue';
import { signInitData } from '../miniapp/services/init-data.mts';
import { telegramTables } from '../schema.mts';

export { type ContractClock, rateGateContract, sessionContract, stateContract, vaultContract } from './contracts.mts';
// The fake Bot API, the fake Telegram server with the `/__tg` chat page and the update factories
// live in the QA library. This entry keeps their names.
export {
  FAKE_API_URL,
  FakeBotApi,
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

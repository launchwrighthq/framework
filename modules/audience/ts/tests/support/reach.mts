// A seeded store for the reach rows: auth users with Telegram rows, push subscriptions,
// preferences and push prompts.
import { randomUUID } from 'node:crypto';
import { authTables } from '@launchwrighthq/auth';
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { notifyTables, preferences, pushPrompts, subscriptions } from '@launchwrighthq/notify';
import { botUsers } from '@launchwrighthq/telegram';
import type { NotifyFacts } from '../../src/index.mts';

export const TENANT = '0190f0f0-0000-7000-8000-000000000001';
export const AT = new Date('2026-12-12T10:00:00Z');
/** One type (`news`) with an email and a Telegram channel. */
export const FACTS: NotifyFacts = { emailTypes: 1, cells: 2, matrix: [{ type: 'news', channel: 'email' }, { type: 'news', channel: 'telegram' }] };

export interface ReachStore {
  db: Db;
  /** u1: Telegram from a message, web push, email. */
  u1: string;
  /** u2: a blocked Telegram row, email off for every type. */
  u2: string;
  /** u3: no email, Telegram allowed, every cell off. */
  u3: string;
  /** u4: email only. */
  u4: string;
}

async function telegramRow(db: Db, userId: string, tgUserId: number, source: string, blocked: boolean): Promise<void> {
  await db.insert(botUsers).values({ tenantId: TENANT, botId: 1, tgUserId, chatId: tgUserId, userId, writeAccessAt: AT, writeAccessSource: source, blockedAt: blocked ? AT : null });
}

async function off(db: Db, userId: string, channel: string): Promise<void> {
  await db.insert(preferences).values({ tenantId: TENANT, userId, type: 'news', channel, mode: 'off' });
}

export async function reachStore(): Promise<ReachStore> {
  const db = await createTestDb([...authTables, ...notifyTables, botUsers]);
  const [u1, u2, u3, u4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as [string, string, string, string];
  await db.insert(users).values([
    { id: u1, tenantId: TENANT, email: 'u1@example.com' },
    { id: u2, tenantId: TENANT, email: 'u2@example.com' },
    { id: u3, tenantId: TENANT, email: null },
    { id: u4, tenantId: TENANT, email: 'u4@example.com' },
  ]);
  await telegramRow(db, u1, 101, 'message', false);
  await telegramRow(db, u2, 102, 'miniapp', true);
  await telegramRow(db, u3, 103, 'write_access_allowed', false);
  await db.insert(subscriptions).values({ tenantId: TENANT, userId: u1, channel: 'webpush', address: 'https://push.example/u1' });
  await off(db, u2, 'email');
  await off(db, u3, 'email');
  await off(db, u3, 'telegram');
  for (const outcome of ['granted', 'denied', 'asked']) {
    await db.insert(pushPrompts).values({ tenantId: TENANT, deviceId: randomUUID(), userId: u1, outcome, askedAt: AT, answeredAt: outcome === 'asked' ? null : AT });
  }
  return { db, u1, u2, u3, u4 };
}

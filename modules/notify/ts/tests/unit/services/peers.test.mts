// The local interfaces of the optional peer `telegram` of notify. The typecheck assigns the real
// telegram modules to them, so a telegram change that breaks notify fails the gate.
import type { BotUserStore, DeliveryResult } from '@launchwrighthq/telegram';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { BotApiPeer, TelegramDelivery, TelegramPeer } from '../../../src/services/peers.mts';

describe('the optional peer interfaces of notify', () => {
  it('matches the real telegram module and its bot-api subpath', async () => {
    const telegram: TelegramPeer<BotUserStore> = await import('@launchwrighthq/telegram');
    const botApi: BotApiPeer = await import('@launchwrighthq/telegram/bot-api');
    expectTypeOf<DeliveryResult>().toExtend<TelegramDelivery>();
    expect([telegram.TELEGRAM_SENDER.name, telegram.TELEGRAM_USERS.name, telegram.TELEGRAM_BOTS.name]).toEqual(['telegram.sender', 'telegram.users', 'telegram.bots']);
    expect(botApi.BotApi).toBe(telegram.BotApi);
  });
});

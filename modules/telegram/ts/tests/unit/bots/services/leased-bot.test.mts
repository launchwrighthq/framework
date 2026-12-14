// A reader in a managed bot: the start hook and the welcome card of an active lease, a command into
// its Mini App route, a block, and the moved card of a free bot.
import type { Db } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TgUpdate } from '../../../../src/engine/services/types.mts';
import { createTelegramTestDb, makeUpdate } from '../../../../src/testing/index.mts';
import { createdLease, MINI_APP, type ManagedStack, managedStack, PARTNER_BOT, READER, VIP } from '../../../support/managed.mts';

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});

afterEach(async () => {
  await db.close();
});

async function send(s: ManagedStack, update: TgUpdate): Promise<void> {
  const bot = await s.h.registry.get(PARTNER_BOT.id);
  if (!bot) throw new Error('the managed bot has no row');
  await s.h.runtime.process(bot, update);
}

/** The messages that the managed bot sent to the reader. */
function sent(s: ManagedStack, method = 'sendMessage'): Array<Record<string, unknown>> {
  return s.h.api.calls.filter((c) => c.botId === PARTNER_BOT.id && c.method === method && c.params.chat_id === READER.id).map((c) => c.params);
}

function membership(status: string): TgUpdate {
  const bot = { id: PARTNER_BOT.id, is_bot: true, first_name: 'Pod Bot' };
  return {
    update_id: 90_001,
    my_chat_member: { chat: { id: READER.id, type: 'private' }, from: READER, date: 1_700_000_000, old_chat_member: { status: 'member', user: bot }, new_chat_member: { status, user: bot } },
  };
}

describe('leasedBotsFeature', () => {
  it('records a start through the owner hook and sends the welcome card', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    await send(s, makeUpdate.command('start', 'lnk_7', { from: READER }));
    expect(s.log.starts).toEqual([{ lease: lease.id, start: { userId: READER.id, chatId: READER.id, payload: 'lnk_7', locale: 'en', firstName: 'Reader' } }]);
    expect(sent(s)).toEqual([
      {
        chat_id: READER.id,
        text: 'Welcome! Open the app to start.',
        reply_markup: { inline_keyboard: [[{ text: 'Open', web_app: { url: `${MINI_APP}?bot=${PARTNER_BOT.id}&startapp=lnk_7` } }]] },
      },
    ]);
  });

  it('sends the card of the product provider as a photo', async () => {
    const s = managedStack(db, { hooks: { card: async (input) => ({ text: `Hi ${input.reader.first_name ?? ''} from ${input.lease?.name ?? ''}`, photo: 'https://cdn.example.com/art.png' }) } });
    await createdLease(s);
    await send(s, makeUpdate.command('start', '', { from: READER }));
    expect(sent(s, 'sendPhoto')).toEqual([{ chat_id: READER.id, photo: 'https://cdn.example.com/art.png', caption: 'Hi Reader from Pod Bot' }]);
  });

  it('answers a registered command with a button into its Mini App route', async () => {
    const s = managedStack(db, { commands: [VIP] });
    await createdLease(s);
    await send(s, makeUpdate.command('vip', '', { from: READER }));
    expect(sent(s)).toEqual([{ chat_id: READER.id, text: 'vip.line', reply_markup: { inline_keyboard: [[{ text: 'vip.button', web_app: { url: `${MINI_APP}/vip?bot=${PARTNER_BOT.id}` } }]] } }]);
    expect(s.log.starts).toEqual([]);
  });

  it('sends the welcome card again for any other message', async () => {
    const s = managedStack(db);
    await createdLease(s);
    await send(s, makeUpdate.message('hello', { from: READER }));
    expect(sent(s).map((m) => m.text)).toEqual(['Welcome! Open the app to start.']);
  });

  it('records a block and an unblock through the owner hook', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    await send(s, membership('kicked'));
    await send(s, membership('member'));
    expect(s.log.membership).toEqual([
      { lease: lease.id, userId: READER.id, status: 'kicked' },
      { lease: lease.id, userId: READER.id, status: 'member' },
    ]);
  });

  it('answers every message of a freed bot with the moved card and records no start', async () => {
    const s = managedStack(db, { commands: [VIP] });
    const lease = await createdLease(s);
    await s.manager.end(lease.id);
    await send(s, makeUpdate.command('start', 'lnk_7', { from: READER }));
    await send(s, makeUpdate.command('vip', '', { from: READER }));
    await send(s, membership('kicked'));
    expect(sent(s)).toEqual([
      { chat_id: READER.id, text: 'This bot has moved. It no longer answers here.' },
      { chat_id: READER.id, text: 'This bot has moved. It no longer answers here.' },
    ]);
    expect(s.log.starts).toEqual([]);
    expect(s.log.membership).toEqual([]);
  });
});

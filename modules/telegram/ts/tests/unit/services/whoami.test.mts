// The `telegram-whoami` feature: `/whoami` answers any caller with the user id an admin whitelists,
// the chat and the roles.
import { describe, expect, it } from 'vitest';
import { whoamiFeature, whoamiText } from '../../../src/services/whoami.mts';
import { makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../support/harness.mts';

function setup(opts?: Parameters<typeof whoamiFeature>[0]) {
  return harness({ features: [whoamiFeature(opts)], dict: { en: {} } });
}

async function send(h: ReturnType<typeof setup>, from: number): Promise<string | undefined> {
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.message('/whoami', { from: { ...TEST_USER, id: from }, chat: { id: from, type: 'private' } }));
  return (h.api.callsOf('sendMessage').at(-1) as { text: string } | undefined)?.text;
}

describe('whoamiText', () => {
  it('names the user id, the username, the chat and the roles', () => {
    expect(whoamiText({ userId: 9001, username: 'ada', chatId: 9001, chatType: 'private', roles: ['user', 'admin'] })).toBe('User: 9001 (@ada)\nChat: 9001 (private)\nRoles: user, admin');
  });

  it('says so when the caller has no username', () => {
    expect(whoamiText({ userId: 9001, username: undefined, chatId: 9001, chatType: 'private', roles: ['user'] })).toBe('User: 9001\nChat: 9001 (private)\nRoles: user');
  });
});

describe('whoamiFeature', () => {
  it('answers the caller with the user id and the admin role', async () => {
    const text = await send(setup(), ADMIN_ID);
    expect(text).toContain(String(ADMIN_ID));
    expect(text).toContain('admin');
  });

  it('treats /whoami as unknown when a project sets an access rule', async () => {
    expect(await send(setup({ access: 'admin' }), TEST_USER.id)).toBeUndefined();
  });
});

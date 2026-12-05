// The `telegram-cancel` feature: `/cancel` clears the wizard session and the router nav session of
// the chat, then confirms.
import { describe, expect, it } from 'vitest';
import { sessionKey } from '../../../src/engine/services/context.mts';
import { cancelFeature } from '../../../src/services/cancel.mts';
import { makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { BOT_A, harness } from '../../support/harness.mts';

const DICT = { en: { 'telegram.cancel.done': 'Canceled.' } };
const USER = TEST_USER.id;

function wizardKey(): string {
  return sessionKey(BOT_A.id, USER, USER, 'wizard');
}

function navKey(): string {
  return sessionKey(BOT_A.id, USER, USER, 'nav');
}

describe('cancelFeature', () => {
  it('clears a started wizard and nav stack and confirms the cancel', async () => {
    const h = harness({ features: [cancelFeature()], dict: DICT });
    await h.sessions.set(wizardKey(), { id: 'demo', step: 'name' }, 60_000);
    await h.sessions.set(navKey(), { stack: ['home', 'settings'] }, 60_000);
    const bot = (await h.registry.get(BOT_A.id))!;

    await h.runtime.process(bot, makeUpdate.message('/cancel'));

    expect(await h.sessions.get(wizardKey())).toBeUndefined();
    expect(await h.sessions.get(navKey())).toBeUndefined();
    expect((h.api.callsOf('sendMessage').at(-1) as { text: string }).text).toBe(DICT.en['telegram.cancel.done']);
  });

  it('confirms the cancel when no flow is running', async () => {
    const h = harness({ features: [cancelFeature()], dict: DICT });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.message('/cancel'));
    expect((h.api.callsOf('sendMessage').at(-1) as { text: string }).text).toBe(DICT.en['telegram.cancel.done']);
  });
});

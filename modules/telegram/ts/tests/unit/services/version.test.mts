// The `telegram-version` feature: `/version` answers the admin role with the stamp, and the admin's
// command menu lists it.
import type { Stamp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { DefaultAccessPolicy } from '../../../src/engine/services/access.mts';
import { MenuSync } from '../../../src/menu/services/menu-sync.mts';
import { versionFeature, versionText } from '../../../src/services/version.mts';
import { makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../support/harness.mts';

const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };
const OTHER = 4242;

function setup() {
  return harness({ features: [versionFeature({ stamp: STAMP, environment: 'staging', adminRole: 'admin' })], dict: { en: {} } });
}

async function send(h: ReturnType<typeof setup>, from: number): Promise<string | undefined> {
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.message('/version', { from: { ...TEST_USER, id: from }, chat: { id: from, type: 'private' } }));
  return (h.api.callsOf('sendMessage').at(-1) as { text: string } | undefined)?.text;
}

describe('versionText', () => {
  it('names the version, the release, the build time and the environment', () => {
    expect(versionText(STAMP, 'production')).toBe('1.4.0 (1842-a1b2c3d)\nBuilt: 2026-11-20T10:31:07Z\nEnvironment: production');
  });

  it('says so when the app has no environment name', () => {
    expect(versionText(STAMP, undefined)).toBe('1.4.0 (1842-a1b2c3d)\nBuilt: 2026-11-20T10:31:07Z\nEnvironment: not set');
  });
});

describe('versionFeature', () => {
  it('answers /version for the admin role with the stamp', async () => {
    expect(await send(setup(), ADMIN_ID)).toBe(versionText(STAMP, 'staging'));
  });

  it('treats /version as an unknown command for a user without the admin role', async () => {
    expect(await send(setup(), OTHER)).toBeUndefined();
  });

  it('puts /version in the menu of the admin role only', async () => {
    const h = setup();
    const sync = new MenuSync({
      api: (id) => h.registry.api(id),
      features: h.features,
      policy: new DefaultAccessPolicy(),
      roles: h.roles,
      translator: () => h.translator,
      store: () => h.sessions,
    });
    const results = await sync.sync((await h.registry.get(BOT_A.id))!);
    expect(results.map((r) => `${r.scope}/${r.action}`)).toEqual(['default/deleted', 'all_group_chats/deleted', 'all_chat_administrators/deleted', `chat:${ADMIN_ID}/set`]);
    expect(h.api.callsOf('setMyCommands')).toEqual([{ commands: [{ command: 'version', description: 'Version and release' }], scope: { type: 'chat', chat_id: ADMIN_ID } }]);
  });
});

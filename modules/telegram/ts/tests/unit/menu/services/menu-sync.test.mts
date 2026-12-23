// The menu sync per scope and language with a hash gate, the chat scopes of privileged users, the
// delete of a stale chat scope, and the profile sync.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ConfigRoleProvider, DefaultAccessPolicy } from '../../../../src/engine/services/access.mts';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { defineRouter } from '../../../../src/engine/services/navigator.mts';
import { route } from '../../../../src/engine/services/screen.mts';
import { assertMenuParity, MENU_LIMIT, menuLanguages, MenuSync } from '../../../../src/menu/services/menu-sync.mts';
import { ProfileSync } from '../../../../src/menu/services/profile-sync.mts';
import { localeKey } from '../../../../src/services/locale.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, BOT_B, harness } from '../../../support/harness.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

const features = [
  defineFeature({
    name: 'core',
    commands: { start: () => undefined, help: () => undefined },
    menu: [
      { command: 'start', description: 'cmd.start', priority: 1 },
      { command: 'help', description: 'cmd.help', priority: 2 },
    ],
  }),
  defineFeature({ name: 'admin', access: 'admin', commands: { stats: () => undefined }, menu: [{ command: 'stats', description: 'cmd.admin', priority: 3 }] }),
];

const dict = {
  en: { 'cmd.start': 'Start', 'cmd.help': 'Help', 'cmd.admin': 'Stats' },
  'ru-RU': { 'cmd.start': 'Старт', 'cmd.help': 'Помощь', 'cmd.admin': 'Статистика' },
};

function setup(roles = new ConfigRoleProvider({ defaultRoles: ['user'], roles: { admin: [ADMIN_ID] }, permissions: {} }, [BOT_A.id, BOT_B.id])) {
  const h = harness({ features, dict });
  const sync = new MenuSync({
    api: (id) => h.registry.api(id),
    features: h.features,
    policy: new DefaultAccessPolicy(),
    roles,
    translator: () => h.translator,
    store: () => h.sessions,
  });
  return { h, sync };
}

describe('menu sync', () => {
  it('maps locales to Telegram language codes, one per code', () => {
    expect(menuLanguages(['en-US', 'ru-RU', 'pt-BR', 'pt-PT'])).toEqual([
      { locale: 'en-US', language: 'en' },
      { locale: 'ru-RU', language: 'ru' },
      { locale: 'pt-BR', language: 'pt' },
    ]);
  });

  it('sets the default, group, administrator and chat scopes, then skips unchanged scopes', async () => {
    const { h, sync } = setup();
    const bot = (await h.registry.get(BOT_A.id))!;
    const first = await sync.sync(bot);
    expect(first.map((r) => `${r.scope}/${r.language}/${r.action}`)).toEqual([
      'default//set',
      'default/ru/set',
      'all_group_chats//set',
      'all_chat_administrators//set',
      'all_group_chats/ru/set',
      'all_chat_administrators/ru/set',
      `chat:${ADMIN_ID}//set`,
    ]);
    const calls = h.api.callsOf('setMyCommands');
    expect(calls[0]).toEqual({ commands: [{ command: 'start', description: 'Start' }, { command: 'help', description: 'Help' }] });
    expect(calls[1]).toEqual({ commands: [{ command: 'start', description: 'Старт' }, { command: 'help', description: 'Помощь' }], language_code: 'ru' });
    expect(calls[2]).toMatchObject({ scope: { type: 'all_group_chats' }, commands: [{ command: 'start' }, { command: 'help' }] });
    expect(calls[3]).toMatchObject({ scope: { type: 'all_chat_administrators' }, commands: [{ command: 'start' }, { command: 'help' }] });
    expect(calls[6]).toMatchObject({ scope: { type: 'chat', chat_id: ADMIN_ID }, commands: [{ command: 'start' }, { command: 'help' }, { command: 'stats', description: 'Stats' }] });

    const second = await sync.sync(bot);
    expect(second.every((r) => r.action === 'unchanged')).toBe(true);
    expect(h.api.callsOf('setMyCommands')).toHaveLength(7);

    const forced = await sync.sync(bot, { force: true });
    expect(forced.filter((r) => r.action === 'set')).toHaveLength(7);
  });

  it('shows an administrator command in the administrator scope only', async () => {
    const scoped = [
      defineFeature({ name: 'core', commands: { start: () => undefined }, menu: [{ command: 'start', description: 'cmd.start', priority: 1 }] }),
      defineFeature({ name: 'mod', access: 'moderator', commands: { ban: () => undefined }, menu: [{ command: 'ban', description: 'cmd.admin', priority: 2 }] }),
    ];
    const h = harness({ features: scoped, dict });
    const sync = new MenuSync({
      api: (id) => h.registry.api(id),
      features: h.features,
      policy: new DefaultAccessPolicy(),
      roles: new ConfigRoleProvider({ defaultRoles: ['user'], roles: {}, permissions: {} }, [BOT_A.id]),
      translator: () => h.translator,
      store: () => h.sessions,
      groupAdminRoles: ['moderator'],
    });
    await sync.sync((await h.registry.get(BOT_A.id))!);
    const calls = h.api.callsOf('setMyCommands');
    const group = calls.find((c) => (c.scope as { type?: string } | undefined)?.type === 'all_group_chats');
    const admin = calls.find((c) => (c.scope as { type?: string } | undefined)?.type === 'all_chat_administrators');
    expect((group?.commands as Array<{ command: string }>).map((c) => c.command)).toEqual(['start']);
    expect((admin?.commands as Array<{ command: string }>).map((c) => c.command)).toEqual(['start', 'ban']);
  });

  it('builds the menu from the router commands with no menu entries', async () => {
    const router = defineRouter({
      name: 'panel',
      home: 'home',
      routes: [route('home', { view: () => ({ text: 'Home' }) }), route('bots', { view: () => ({ text: 'Bots' }) })],
      commands: { mybots: 'bots' },
    });
    const h = harness({ features: [router], dict: { en: { 'telegram.menu.mybots': 'My bots' } } });
    const sync = new MenuSync({
      api: (id) => h.registry.api(id),
      features: h.features,
      policy: new DefaultAccessPolicy(),
      roles: new ConfigRoleProvider({ defaultRoles: ['user'], roles: {}, permissions: {} }, [BOT_A.id]),
      translator: () => h.translator,
      store: () => h.sessions,
    });
    await sync.sync((await h.registry.get(BOT_A.id))!);
    const sent = h.api.callsOf('setMyCommands')[0] as { commands: Array<{ command: string; description: string }> };
    expect(sent.commands).toEqual([{ command: 'mybots', description: 'My bots' }]);
  });

  it('deletes the chat scope of a user who lost the role', async () => {
    const roles = new ConfigRoleProvider({ defaultRoles: ['user'], roles: { admin: [ADMIN_ID] }, permissions: {} }, [BOT_A.id, BOT_B.id]);
    const { h, sync } = setup(roles);
    const bot = (await h.registry.get(BOT_A.id))!;
    await sync.sync(bot);
    (roles as unknown as { cfg: { roles: Record<string, number[]> } }).cfg.roles = {};
    const after = await sync.sync(bot);
    expect(after.find((r) => r.scope === `chat:${ADMIN_ID}`)?.action).toBe('deleted');
    expect(h.api.callsOf('deleteMyCommands')).toEqual([{ scope: { type: 'chat', chat_id: ADMIN_ID } }]);
  });

  it('refuses a menu over the hundred-command cap and names the dropped commands', async () => {
    const names = Array.from({ length: MENU_LIMIT + 1 }, (_, i) => `c${String(i).padStart(3, '0')}`);
    const many = defineFeature({
      name: 'many',
      commands: Object.fromEntries(names.map((n) => [n, () => undefined])),
      menu: names.map((n, i) => ({ command: n, description: 'cmd.help', priority: i })),
    });
    const h = harness({ features: [many], dict });
    const sync = new MenuSync({
      api: (id) => h.registry.api(id),
      features: h.features,
      policy: new DefaultAccessPolicy(),
      roles: new ConfigRoleProvider({ defaultRoles: ['user'], roles: {}, permissions: {} }, [BOT_A.id]),
      translator: () => h.translator,
      store: () => h.sessions,
    });
    const error = await sync.sync((await h.registry.get(BOT_A.id))!).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ code: 'telegram.menu.over_cap', context: { limit: MENU_LIMIT, dropped: names.slice(MENU_LIMIT) } });
    expect(h.api.callsOf('setMyCommands')).toEqual([]);
  });

  it('rejects a visible command that no menu scope holds', async () => {
    const feature = defineFeature({
      name: 'core',
      commands: { start: () => undefined, ping: () => undefined },
      menu: [{ command: 'start', description: 'cmd.start', priority: 1 }],
    });
    const actor = { botId: BOT_A.id, locale: 'en', roles: ['user'], permissions: new Set<string>() };
    const policy = new DefaultAccessPolicy();
    const error = await assertMenuParity([feature], actor, policy, (k) => k).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect(error).toMatchObject({ code: 'telegram.menu.parity', context: { missing: ['ping'] } });
    await expect(assertMenuParity([feature], actor, policy, (k) => k, ['ping'])).resolves.toBeUndefined();
  });

  it('syncs the profile per language with the same hash gate', async () => {
    const { h } = setup();
    const profile = new ProfileSync({ api: (id) => h.registry.api(id), translator: () => h.translator, store: () => h.sessions });
    const bot = (await h.registry.get(BOT_A.id))!;
    const spec = { name: 'Brand', description: { key: 'cmd.help' }, menuButton: { text: 'Open', url: 'https://app.example.com' } };
    const first = await profile.sync(bot, spec);
    expect(first.map((r) => `${r.scope}/${r.language}/${r.action}`)).toEqual(['name//set', 'description//set', 'description/ru/set', 'menuButton//set']);
    expect(h.api.callsOf('setMyDescription')).toEqual([{ description: 'Help' }, { description: 'Помощь', language_code: 'ru' }]);
    expect(h.api.callsOf('setChatMenuButton')).toEqual([{ menu_button: { type: 'web_app', text: 'Open', web_app: { url: 'https://app.example.com' } } }]);
    const second = await profile.sync(bot, spec);
    expect(second.every((r) => r.action === 'unchanged')).toBe(true);
  });
});

describe('syncChat', () => {
  const hello = defineFeature({ name: 'hello', commands: { hello: (ctx) => ctx.syncMenu().then(() => undefined) } });
  const actorIn = (locale: string, userId?: number) => ({ botId: BOT_A.id, ...(userId ? { userId } : {}), chatId: -100, chatType: 'supergroup' as const, locale, roles: ['user'], permissions: new Set<string>() });

  it('sets the menu of one reader in the locale of the actor, and skips an unchanged one', async () => {
    const h = harness({ features, dict });
    const bot = (await h.registry.get(BOT_A.id))!;
    expect(await h.menu.syncChat(bot, actorIn('ru-RU', 42))).toMatchObject({ scope: 'chat:42', action: 'set' });
    expect(await h.menu.syncChat(bot, actorIn('ru-RU', 42))).toMatchObject({ action: 'unchanged' });
    expect(await h.menu.syncChat(bot, actorIn('en', 42))).toMatchObject({ action: 'set' });
    expect(h.api.callsOf('setMyCommands')).toEqual([
      { commands: [{ command: 'start', description: 'Старт' }, { command: 'help', description: 'Помощь' }], scope: { type: 'chat', chat_id: 42 } },
      { commands: [{ command: 'start', description: 'Start' }, { command: 'help', description: 'Help' }], scope: { type: 'chat', chat_id: 42 } },
    ]);
    await expect(h.menu.syncChat(bot, actorIn('en'))).rejects.toMatchObject({ code: 'telegram.menu.no_user' });
  });

  it('runs from a handler with ctx.syncMenu', async () => {
    const h = harness({ features: [...features, hello], dict });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('hello', '', { from: { ...TEST_USER, language_code: 'ru' } }));
    expect(h.api.callsOf('setMyCommands')).toEqual([
      { commands: [{ command: 'start', description: 'Старт' }, { command: 'help', description: 'Помощь' }], scope: { type: 'chat', chat_id: TEST_USER.id } },
    ]);
  });

  it('gives a reader who lost a role the open menu in the picked language', async () => {
    const roles = new ConfigRoleProvider({ defaultRoles: ['user'], roles: { admin: [ADMIN_ID] }, permissions: {} }, [BOT_A.id]);
    const h = harness({ features, dict, roles });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.state.set(localeKey(BOT_A.id, ADMIN_ID), 'ru-RU');
    await h.menu.sync(bot);
    roles.privileged = async () => [];
    roles.resolve = async () => ({ roles: ['user'] });
    await h.menu.sync(bot);
    expect(h.api.callsOf('setMyCommands').at(-1)).toEqual({
      commands: [{ command: 'start', description: 'Старт' }, { command: 'help', description: 'Помощь' }],
      scope: { type: 'chat', chat_id: ADMIN_ID },
    });
    expect(h.api.callsOf('deleteMyCommands')).toEqual([]);
  });
});

describe('profile texts', () => {
  const texts = { en: { 'bot.name': 'Shop of {owner}' }, ru: { 'bot.name': 'Магазин {owner}' } };
  const profileOf = () => {
    const log = recordingLogger();
    const h = harness({ dict: texts });
    return { h, log, profile: new ProfileSync({ api: (id) => h.registry.api(id), translator: () => h.translator, store: () => h.sessions, log }) };
  };

  it('puts values into a key text, given as an object or per locale', async () => {
    const { h, log, profile } = profileOf();
    const bot = (await h.registry.get(BOT_A.id))!;
    await profile.sync(bot, { name: { key: 'bot.name', values: { owner: 'Ann' } } });
    await profile.sync(bot, { name: { key: 'bot.name', values: (locale) => ({ owner: locale === 'ru' ? 'Анна' : 'Anna' }) } });
    expect(h.api.callsOf('setMyName').map((c) => c.name)).toEqual(['Shop of Ann', 'Магазин Ann', 'Shop of Anna', 'Магазин Анна']);
    expect(log.lines).toEqual([]);
  });

  it('logs a text over the limit of Telegram, which it cuts', async () => {
    const { h, log, profile } = profileOf();
    const bot = (await h.registry.get(BOT_A.id))!;
    await profile.sync(bot, { name: 'n'.repeat(65), shortDescription: 's'.repeat(120) });
    expect(h.api.callsOf('setMyName')).toEqual([{ name: 'n'.repeat(64) }]);
    expect(log.lines).toEqual([{ level: 'warn', message: 'telegram.profile.cut', fields: { bot: 'brand', field: 'name', locale: 'en', length: 65, max: 64 } }]);
  });
});

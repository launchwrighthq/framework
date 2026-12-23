// The provider in a booted app: bindings, boot failures that name the key, permissions, the webhook
// route through the http module.
import { randomBytes } from 'node:crypto';
import { cacheProvider } from '@launchwrighthq/cache';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { ACCOUNT_FOLD_HOOKS, DB, dbProvider, DEFAULT_TENANT_ID, FoldHookRegistry, USER_DATA, USER_SEARCH, UserDataHookRegistry, type UserSearchHook } from '@launchwrighthq/db';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, BootError, createApp, jsonLogger, type Provider, provider } from '@launchwrighthq/kernel';
import { recordingFoldHook } from '@launchwrighthq/db/testing';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { PERMISSIONS, rbacProvider } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeTokenVault } from '../../src/bots/drivers/vault/fake.mts';
import { MANAGED_SYNC_LOCK, managedSyncJob } from '../../src/bots/jobs/managed-sync.job.mts';
import {
  defineFeature,
  REACH_PROBE_LOCK,
  reachProbeJob,
  TELEGRAM,
  TELEGRAM_ALERTS,
  TELEGRAM_BOTS,
  TELEGRAM_FEATURES,
  TELEGRAM_LOCALE,
  TELEGRAM_MANAGED,
  TELEGRAM_RATE_GATE,
  TELEGRAM_SESSIONS,
  TELEGRAM_STATE,
  TELEGRAM_VAULT,
  telegramConfig,
  telegramProvider,
  telegramRoutes,
  telegramUserSearch,
  webhookSecret,
} from '../../src/index.mts';
import { botUsers } from '../../src/schema.mts';
import { createTelegramTables, FAKE_API_URL, FakeBotApi, makeUpdate, TEST_USER } from '../../src/testing/index.mts';
import { BOT_A, BOT_B, MASTER } from '../support/harness.mts';
import { fakeApiProvider } from '../support/fake-api.mts';
import { MINIAPP_BOTS } from '../../src/miniapp/index.mts';
import { MINI_APP, PARTNER_BOT } from '../support/managed.mts';

const logLines: string[] = [];
const quiet = jsonLogger({ write: (line: string) => void logLines.push(line) });
// fixedSizingProvider keeps http off the cgroup files of the host.
const base: Provider[] = [dbProvider, cacheProvider, httpProvider, fixedSizingProvider, queueProvider, i18nProvider, telegramProvider];
const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

function config(telegram: Record<string, unknown>) {
  return { db: { driver: 'pglite' }, queue: { default: 'fake' }, i18n: { locales: ['en'] }, telegram: { apiUrl: FAKE_API_URL, ...telegram } };
}

const good = {
  webhook: { secret: MASTER, baseUrl: 'https://api.example.com' },
  bots: { brand: { token: BOT_A.token }, manager: { token: BOT_B.token, transport: 'polling', manager: true } },
  dedupe: 'db',
};

async function boot(telegram: Record<string, unknown> = good, extra: Provider[] = []): Promise<App> {
  const app = createApp({ providers: [...base, ...extra], config: config(telegram), logger: quiet });
  open.push(app);
  await app.boot();
  await createTelegramTables(app.get(DB));
  return app;
}

async function failure(p: Promise<unknown>): Promise<BootError> {
  return p.then(
    () => {
      throw new Error('boot passed');
    },
    (e: unknown) => e as BootError,
  );
}

describe('telegramProvider', () => {
  it('keeps an access refusal silent with access.refusals', async () => {
    const taps = async (access: Record<string, unknown>) => {
      const fake = new FakeBotApi();
      const app = await boot({ ...good, access }, [fakeApiProvider(fake)]);
      app.get(TELEGRAM_FEATURES).add(defineFeature({ name: 'closed', access: 'admin', actions: { 'closed:open': () => undefined } }));
      await app.get(TELEGRAM).process((await app.get(TELEGRAM_BOTS).get(BOT_A.id))!, makeUpdate.callback('closed:open'));
      return fake.callsOf('answerCallbackQuery');
    };
    expect(await taps({ refusals: 'silent' })).toEqual([{ callback_query_id: expect.any(String) }]);
    expect(await taps({})).toEqual([expect.objectContaining({ show_alert: true })]);
  });

  it('takes the values of a profile text, and refuses a value that is no text or number', async () => {
    const withProfile = (values: Record<string, unknown>) => telegramConfig.safeParse({ bots: { brand: { id: BOT_A.id, profile: { name: { key: 'bot.name', values } } } } });
    expect(withProfile({ city: 'Rome', shows: 3 }).data?.bots.brand?.profile.name).toEqual({ key: 'bot.name', values: { city: 'Rome', shows: 3 } });
    expect(withProfile({ city: ['Rome'] }).success).toBe(false);
  });

  it('registers its fold hook with the configured identity weight beside the other hooks', async () => {
    const accounts = provider({
      name: 'accounts',
      register(app) {
        app.instance(ACCOUNT_FOLD_HOOKS, new FoldHookRegistry().register(recordingFoldHook('notes', 60)));
      },
    });
    const app = await boot({ ...good, accounts: { identityWeight: 25 } }, [accounts]);
    const hooks = app.get(ACCOUNT_FOLD_HOOKS).list();
    expect(hooks.map((h) => [h.module, h.order])).toEqual([
      ['telegram', 40],
      ['notes', 60],
    ]);
    const db = app.get(DB);
    await db.insert(botUsers).values({ tenantId: DEFAULT_TENANT_ID, botId: BOT_A.id, tgUserId: 7, chatId: 7, userId: 'linked' });
    expect(await hooks[0]?.rank({ db, tenantId: DEFAULT_TENANT_ID, userId: 'linked' })).toBe(25);
  });

  it('registers its user data hook when the app binds the user data hooks', async () => {
    const accounts = provider({
      name: 'accounts',
      register(app) {
        app.instance(USER_DATA, new UserDataHookRegistry());
      },
    });
    const app = await boot(good, [accounts]);
    expect(app.get(USER_DATA).list().map((h) => [h.module, h.order])).toEqual([['telegram', 50]]);
  });

  it('adds its users search hook when the app binds the users search', async () => {
    const added: UserSearchHook[] = [];
    const accounts = provider({
      name: 'accounts',
      register(app) {
        app.instance(USER_SEARCH, { addSearch: (hook: UserSearchHook) => added.push(hook) });
      },
    });
    await boot(good, [accounts]);
    expect(added).toEqual([telegramUserSearch]);
  });

  it('keeps the reach probe schedule of one app when another app stops', async () => {
    const reach = { enabled: true, cron: '*/5 * * * *' };
    await boot({ ...good, reach });
    const other = await boot({ ...good, reach });
    open.splice(open.indexOf(other), 1);
    await other.shutdown();
    expect(registeredSchedules().find((s) => s.name === REACH_PROBE_LOCK)).toMatchObject({ cron: reach.cron, def: reachProbeJob });
  });

  it('binds the services and registers its permission leaves', async () => {
    const app = await boot(good, [rbacProvider]);
    expect(app.bindings().find((b) => b.token === 'telegram')).toMatchObject({ boundBy: 'telegram', lifetime: 'singleton' });
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['telegram.bots.read', 'telegram.bots.write']));
    expect((await app.get(TELEGRAM_BOTS).list()).map((b) => `${b.name}:${b.id}`)).toEqual([`brand:${BOT_A.id}`, `manager:${BOT_B.id}`]);
    // The manager bot gets the managed bot feature.
    const manager = (await app.get(TELEGRAM_BOTS).get(BOT_B.id))!;
    expect(app.get(TELEGRAM).allowedUpdates(manager)).toContain('managed_bot');
  });

  it('makes alert sinks that mute a repeated alert for config alerts.windowMs', async () => {
    const windowMs = 60_000;
    const app = await boot({ ...good, alerts: { windowMs } });
    let now = 0;
    const sent: number[] = [];
    const sink = app.get(TELEGRAM_ALERTS)({
      admins: async () => [{ userId: 7 }],
      dm: async () => void sent.push(now),
      render: (_locale, key) => key,
      defaultLocale: 'en',
      clock: { now: () => now },
    });
    for (const at of [0, windowMs - 1, windowMs]) {
      now = at;
      await sink.alert('render', 'bot.alert.render_failed');
    }
    expect(sent).toEqual([0, windowMs]);
  });

  it('selects the db driver for sessions, rate gate and state when db is bound', async () => {
    const app = await boot();
    expect([app.get(TELEGRAM_SESSIONS).driver().name, app.get(TELEGRAM_RATE_GATE).driver().name, app.get(TELEGRAM_STATE).driver().name]).toEqual(['db', 'db', 'db']);
  });

  it('fails boot with kernel.driver.local for a memory session store in a deployed env', async () => {
    const kernel = { deployedEnvs: ['production'], allowLocalDrivers: ['cache.memory', 'queue.fake'] };
    const app = createApp({ providers: base, config: { ...config({ ...good, sessions: { default: 'memory' } }), kernel }, logger: quiet, env: 'production' });
    open.push(app);
    const error = await failure(app.boot());
    expect(error).toMatchObject({ code: 'kernel.driver.local', context: { module: 'telegram.sessions', key: 'telegram.sessions.default', envFile: '.env.production' } });
  });

  it('runs a managed bot from its creation update to an active lease in a booted app', async () => {
    const fake = new FakeBotApi();
    const managed = {
      ...good,
      vault: { default: 'fake' },
      bots: { manager: { id: BOT_B.id, username: 'manager_bot', transport: 'polling', manager: true } },
      managed: { enabled: true, miniAppUrl: MINI_APP },
    };
    const app = await boot(managed, [fakeApiProvider(fake)]);
    await (app.get(TELEGRAM_VAULT).driver() as FakeTokenVault).store({ id: BOT_B.id, name: 'manager' }, BOT_B.token);
    const lease = await app.get(TELEGRAM_MANAGED).open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot', suggestedUsername: PARTNER_BOT.username });
    await app.get(TELEGRAM_MANAGED).leases.markCreating(lease.id, TEST_USER.id);
    const manager = (await app.get(TELEGRAM_BOTS).get(BOT_B.id))!;
    await app.get(TELEGRAM).process(manager, makeUpdate.managedBot(TEST_USER, PARTNER_BOT));
    expect(await app.get(TELEGRAM_MANAGED).leases.get(lease.id)).toMatchObject({ state: 'active', botId: PARTNER_BOT.id, steps: { failed: null } });
    expect(fake.callsOf('setChatMenuButton')).toEqual([{ menu_button: { type: 'web_app', text: 'Open', web_app: { url: `${MINI_APP}?bot=${PARTNER_BOT.id}` } } }]);
    expect(registeredSchedules().find((s) => s.name === MANAGED_SYNC_LOCK)).toMatchObject({ cron: '0 */6 * * *', def: managedSyncJob });
    expect(await app.get(MINIAPP_BOTS).allows(DEFAULT_TENANT_ID, PARTNER_BOT.id)).toBe(true);
  });

  it('fails boot with the key when the managed bot manager has no Mini App', async () => {
    const app = createApp({ providers: base, config: config({ ...good, managed: { enabled: true } }), logger: quiet });
    open.push(app);
    const error = await failure(app.boot());
    expect(error.context).toMatchObject({ module: 'telegram', key: 'telegram.managed.miniAppUrl' });
  });

  it('fails boot with the key when a webhook bot has no webhook secret', async () => {
    const app = createApp({ providers: base, config: { ...config({ bots: { brand: { token: BOT_A.token } } }) }, logger: quiet, env: 'production' });
    open.push(app);
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error.message).toMatch(/key "telegram\.webhook\.secret"/);
    expect(error.message).toMatch(/\.env\.production/);
    expect(error.context).toMatchObject({ module: 'telegram', key: 'telegram.webhook.secret' });
  });

  it('fails boot with the key when the config vault has no token of a bot', async () => {
    const app = createApp({ providers: base, config: config({ webhook: { secret: MASTER }, bots: { brand: { id: BOT_A.id } } }), logger: quiet });
    open.push(app);
    const error = await failure(app.boot());
    expect(error.context).toMatchObject({ key: 'telegram.bots.brand.token' });
  });

  it('fails at createApp with the key of a malformed token', () => {
    expect(() => createApp({ providers: base, config: config({ webhook: { secret: MASTER }, bots: { brand: { token: 'not-a-token' } } }), logger: quiet })).toThrow(
      expect.objectContaining({ name: 'BootError', message: expect.stringMatching(/key "telegram\.bots\.brand\.token"/) }),
    );
  });

  it('fails boot when the secrets vault has no secrets module', async () => {
    const app = createApp({ providers: base, config: config({ webhook: { secret: MASTER }, vault: { default: 'secrets' }, bots: { brand: { id: BOT_A.id } } }), logger: quiet });
    open.push(app);
    expect((await failure(app.boot())).context).toMatchObject({ key: 'telegram.vault.default' });
  });

  it('fails boot when the sealed vault runs in a process with no sealing key', async () => {
    const secrets = { default: 'fake', sealed: { keys: { k2026: 'LW_TEST_TELEGRAM_NO_KEY' }, current: 'k2026' } };
    const telegram = { webhook: { secret: MASTER }, vault: { default: 'sealed' }, bots: { brand: { id: BOT_A.id } } };
    const app = createApp({ providers: [...base, secretsProvider], config: { ...config(telegram), secrets }, logger: quiet });
    open.push(app);
    const error = await failure(app.boot());
    expect(error.context).toMatchObject({ key: 'telegram.vault.default' });
    expect(error.cause).toMatchObject({ code: 'secrets.sealed.key' });
  });

  it('runs a config bot on its config token beside a sealed vault', async () => {
    const sealed = { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') };
    const secrets = { default: 'fake', sealed };
    const app = createApp({ providers: [...base, secretsProvider], config: { ...config({ ...good, vault: { default: 'sealed' } }), secrets }, logger: quiet });
    open.push(app);
    await app.boot();
    await createTelegramTables(app.get(DB));
    expect((await app.get(TELEGRAM_BOTS).api(BOT_A.id)).botId).toBe(BOT_A.id);
  });

  it('asks the language resolver that a project binds', async () => {
    const words = provider({
      name: 'words',
      register(app) {
        app.instance(TELEGRAM_LOCALE, () => 'de');
      },
    });
    const app = createApp({ providers: [...base, words], config: { ...config(good), i18n: { locales: ['en', 'de'] } }, logger: quiet });
    open.push(app);
    await app.boot();
    await createTelegramTables(app.get(DB));
    const bot = (await app.get(TELEGRAM_BOTS).get(BOT_A.id))!;
    expect((await app.get(TELEGRAM).actorOf(bot, makeUpdate.message('x'))).locale).toBe('de');
  });

  it('serves the webhook route: secret, dedupe through queue_inbound, then the feature', async () => {
    const fake = new FakeBotApi();
    const app = await boot(good, [fakeApiProvider(fake)]);
    app.get(TELEGRAM_FEATURES).add(defineFeature({ name: 'hello', commands: { start: (ctx) => ctx.reply('hi').then(() => undefined) } }));
    app.get(TELEGRAM).reset();
    const hono = buildHonoApp(app, [telegramRoutes]);
    const body = JSON.stringify(makeUpdate.command('start', '', { updateId: 31 }));
    const post = (secret: string) =>
      hono.request(`/tg/bots/${BOT_A.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body });
    expect((await post('wrong')).status).toBe(401);
    const first = await post(webhookSecret(MASTER, BOT_A.id));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    const second = await post(webhookSecret(MASTER, BOT_A.id));
    expect(await second.json()).toEqual({ ok: true, duplicate: true });
    await app.get(TELEGRAM).drain();
    expect(logLines.filter((l) => l.includes('telegram.update'))).toEqual([]);
    expect(fake.callsOf('sendMessage')).toEqual([{ chat_id: expect.any(Number), text: 'hi' }]);
  });

  it('sets the webhook of each webhook bot with its derived secret and update kinds', async () => {
    const fake = new FakeBotApi();
    const app = await boot(good, [fakeApiProvider(fake)]);
    const bot = (await app.get(TELEGRAM_BOTS).byName('brand'))!;
    const out = await app.get(TELEGRAM).setWebhook(bot);
    expect(out.url).toBe(`https://api.example.com/tg/bots/${BOT_A.id}`);
    expect(fake.callsOf('setWebhook')).toEqual([{ url: out.url, secret_token: webhookSecret(MASTER, BOT_A.id), allowed_updates: ['callback_query', 'message'] }]);
  });
});

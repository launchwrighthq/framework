// The provider of `telegram`: the engine, the bot registry and the menu sync. The
// `stars` and `mtproto` submodules have their own entry points, so a project without `payments`
// or GramJS loads neither.
import { ACCOUNT_FOLD_HOOKS, DB, USER_DATA, USER_SEARCH } from '@launchwrighthq/db';
import { RATE_POLICIES } from '@launchwrighthq/http';
import { LOCALE_RESOLVER, MESSAGES } from '@launchwrighthq/i18n';
import { type App, BootError, CLOCK, CONFIG, type Container, EVENTS, LOGGER, provider, type Stamp } from '@launchwrighthq/kernel';
import { leader, schedule } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { SEALED_BOX, SECRETS } from '@launchwrighthq/secrets';
import { managedBotsFeature } from './bots/services/managed.mts';
import { BotRegistry, type StaticBot } from './bots/services/registry.mts';
import { BotSync } from './bots/services/sync.mts';
import { REACH_PROBE_LOCK, reachProbeJob } from './jobs/reach-probe.job.mts';
import { AdminAlertSink } from './services/alert.mts';
import { DbBlockedSet } from './services/blocked.mts';
import { ChatStore, membersFeature } from './services/chats.mts';
import { telegramFoldHook } from './services/fold.mts';
import { telegramUserDataHook } from './services/user-data.mts';
import { telegramUserSearch } from './services/user-search.mts';
import { linksFeature, TelegramLinks } from './services/links.mts';
import { ReachProbe } from './services/reach.mts';
import { DbRoleProvider, rolesFeature } from './services/roles.mts';
import { versionFeature } from './services/version.mts';
import { type TelegramConfig, telegramConfig } from './config.mts';
import { ConfigRoleProvider, DefaultAccessPolicy } from './engine/services/access.mts';
import { botIdOfToken } from './engine/services/api.mts';
import { CallbackCodec } from './engine/services/callback.mts';
import { FeatureRegistry } from './engine/services/feature.mts';
import { TelegramRuntime } from './engine/services/runtime.mts';
import { Sender } from './engine/services/sender.mts';
import { I18nTranslator, PlainTranslator } from './engine/services/translator.mts';
import { DbInboundDedupe, MemoryInboundDedupe } from './engine/services/transport.mts';
import { MenuSync } from './menu/services/menu-sync.mts';
import { ProfileSync } from './menu/services/profile-sync.mts';
import { RELEASE_MENU_LOCK, ReleaseMenuSync } from './menu/services/release-sync.mts';
import { telegramPermissions } from './permissions.mts';
import { RateGateManager, SessionManager, sharedSet, StateManager, VaultManager } from './services/managers.mts';
import { BotUserStore } from './services/users.mts';
import {
  TELEGRAM,
  TELEGRAM_ACCESS,
  TELEGRAM_ALERTS,
  TELEGRAM_BLOCKED,
  TELEGRAM_BOT_SYNC,
  TELEGRAM_BOTS,
  TELEGRAM_CHATS,
  TELEGRAM_CODEC,
  TELEGRAM_DEDUPE,
  TELEGRAM_FEATURES,
  TELEGRAM_FETCH,
  TELEGRAM_LINKS,
  TELEGRAM_MENU,
  TELEGRAM_PROFILE,
  TELEGRAM_RATE_GATE,
  TELEGRAM_REACH,
  TELEGRAM_RELEASE_MENU,
  TELEGRAM_ROLES,
  TELEGRAM_SENDER,
  TELEGRAM_SESSIONS,
  TELEGRAM_STATE,
  TELEGRAM_TRANSLATOR,
  TELEGRAM_USERS,
  TELEGRAM_VAULT,
} from './tokens.mts';

/** A boot failure that names the module, the key and the env file. */
function bootError(code: string, facts: { key: string; envFile: string; reason: string }, cause?: unknown): BootError {
  return new BootError(code, `Boot failed in module "telegram": key "${facts.key}" ${facts.reason}. Check ${facts.envFile}.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { module: 'telegram', key: facts.key, envFile: facts.envFile },
  });
}

/** The config bots with their ids. A token's prefix gives the id; a given id must match it. */
export function staticBots(cfg: TelegramConfig, envFile: string): StaticBot[] {
  return Object.entries(cfg.bots).map(([name, b]) => {
    const fromToken = b.token !== undefined ? botIdOfToken(b.token) : undefined;
    // eslint-disable-next-line no-restricted-syntax -- the bot id from a token is public, not a secret
    if (fromToken !== undefined && b.id !== undefined && fromToken !== b.id) {
      throw bootError('telegram.bots.id', { key: `telegram.bots.${name}.id`, envFile, reason: 'differs from the id in the token' });
    }
    return {
      name,
      id: (fromToken ?? b.id) as number,
      ...(b.username ? { username: b.username } : {}),
      transport: b.transport,
      manager: b.manager,
      ...(b.tenantId ? { tenantId: b.tenantId } : {}),
    };
  });
}

function logOf(app: App) {
  return app.has(LOGGER) ? app.get(LOGGER).child({ module: 'telegram' }) : undefined;
}

/** The schedule of job `telegram.reach-probe` per app, removed at the shutdown of that app. */
const unscheduleReach = new WeakMap<App, () => void>();

/** The `log` option of a service: the child logger of the app, when the app has one. */
function logOpt(app: App) {
  const log = logOf(app);
  return log ? { log } : {};
}

/** The session, rate gate, state and vault managers, and the small stores and policies of the engine. */
function bindStores(app: App, cfg: TelegramConfig, bots: StaticBot[], tokens: Readonly<Record<string, string | undefined>>): void {
  app.singleton(TELEGRAM_SESSIONS, (c) => new SessionManager(sharedSet(cfg.sessions, c), c));
  app.singleton(TELEGRAM_RATE_GATE, (c) => new RateGateManager(sharedSet(cfg.rateGate, c), c));
  app.singleton(TELEGRAM_STATE, (c) => new StateManager(sharedSet(cfg.state, c), c));
  app.singleton(TELEGRAM_ALERTS, (c) => (deps) => new AdminAlertSink({ store: c.get(TELEGRAM_STATE).driver(), clock: c.get(CLOCK), ...logOpt(app), ...deps, windowMs: cfg.alerts.windowMs }));
  app.singleton(TELEGRAM_VAULT, (c) => new VaultManager(cfg.vault, c, tokens));
  app.singleton(TELEGRAM_FEATURES, () => new FeatureRegistry());
  app.singleton(TELEGRAM_ACCESS, () => new DefaultAccessPolicy());
  app.singleton(TELEGRAM_ROLES, (c) =>
    cfg.access.provider === 'db'
      ? new DbRoleProvider(() => c.get(DB), cfg.access, async (botId) => (await c.get(TELEGRAM_BOTS).get(botId))?.tenantId, () => c.getOr(EVENTS, undefined))
      : new ConfigRoleProvider(cfg.access, bots.map((b) => b.id)),
  );
  app.singleton(TELEGRAM_TRANSLATOR, (c) => (c.has(MESSAGES) && c.has(LOCALE_RESOLVER) ? new I18nTranslator(c.get(MESSAGES), c.get(LOCALE_RESOLVER)) : new PlainTranslator()));
  app.singleton(TELEGRAM_CODEC, (c) => new CallbackCodec(() => c.get(TELEGRAM_SESSIONS).driver(), { refTtlMs: cfg.callbacks.refTtlMs }));
  app.singleton(TELEGRAM_DEDUPE, (c) => ((cfg.dedupe ?? 'db') === 'db' ? new DbInboundDedupe(() => c.get(DB)) : new MemoryInboundDedupe()));
  app.singleton(TELEGRAM_BLOCKED, (c) => new DbBlockedSet(() => c.get(DB), () => c.getOr(EVENTS, undefined)));
  app.singleton(TELEGRAM_USERS, (c) => new BotUserStore(() => c.get(DB)));
}

/** The sender, the bot registry and the bot sync. */
function bindBots(app: App, cfg: TelegramConfig, bots: StaticBot[]): void {
  app.singleton(
    TELEGRAM_SENDER,
    (c) =>
      new Sender({
        gate: () => c.get(TELEGRAM_RATE_GATE).driver(),
        clock: c.get(CLOCK),
        policies: () => (c.has(RATE_POLICIES) ? c.get(RATE_POLICIES) : undefined),
        limits: { ...cfg.limits, floodCapSec: cfg.transport.floodCapSec },
        ...logOpt(app),
        onBlocked: async (botId, chatId) => {
          if (typeof chatId === 'number') await c.get(TELEGRAM_BLOCKED).add(botId, chatId);
        },
      }),
  );
  app.singleton(
    TELEGRAM_BOTS,
    (c) =>
      new BotRegistry({
        static: bots,
        vault: () => c.get(TELEGRAM_VAULT).driver(),
        db: () => (c.has(DB) ? c.get(DB) : undefined),
        api: { apiUrl: cfg.apiUrl, timeoutMs: cfg.timeoutMs, ...(c.has(TELEGRAM_FETCH) ? { fetch: c.get(TELEGRAM_FETCH) } : {}) },
        ...logOpt(app),
        onAdded: async (bot) => {
          await c.get(TELEGRAM_BOT_SYNC).sync(bot);
        },
      }),
  );
  app.singleton(
    TELEGRAM_BOT_SYNC,
    (c) =>
      new BotSync({
        ...(cfg.webhook.baseUrl && cfg.webhook.secret ? { setWebhook: (bot) => c.get(TELEGRAM).setWebhook(bot) } : {}),
        syncMenu: (bot) => c.get(TELEGRAM_MENU).sync(bot),
        syncProfile: (bot, profile) => c.get(TELEGRAM_PROFILE).sync(bot, profile),
        profileOf: (bot) => {
          const profile = bot.kind === 'db' || bot.kind === 'managed' ? cfg.dbBots.profile : cfg.bots[bot.name]?.profile;
          return profile && Object.keys(profile).length > 0 ? profile : undefined;
        },
        ...logOpt(app),
      }),
  );
}

/** The chat store, the links and the reach probe. Schedules the probe when `telegram.reach.enabled` is set. */
function bindReach(app: App, cfg: TelegramConfig): void {
  app.singleton(TELEGRAM_CHATS, (c) => new ChatStore(() => c.get(DB), c.get(CLOCK)));
  app.singleton(TELEGRAM_LINKS, (c) => new TelegramLinks({ db: () => c.get(DB), clock: c.get(CLOCK), bot: (botId) => c.get(TELEGRAM_BOTS).get(botId), ttlMs: cfg.links.ttlMs, ...logOpt(app) }));
  app.singleton(
    TELEGRAM_REACH,
    (c) =>
      new ReachProbe({
        bots: () => c.get(TELEGRAM_BOTS).list(),
        api: (botId) => c.get(TELEGRAM_BOTS).api(botId),
        sender: c.get(TELEGRAM_SENDER),
        users: () => c.get(TELEGRAM_USERS),
        clock: c.get(CLOCK),
        batch: cfg.reach.batch,
        ...logOpt(app),
      }),
  );
  if (!cfg.reach.enabled) return;
  unscheduleReach.set(app, schedule(REACH_PROBE_LOCK, cfg.reach.cron, reachProbeJob));
}

/** Adds each built-in feature that config turns on and the project did not add itself. */
function addBuiltins(app: App, cfg: TelegramConfig, c: Container): void {
  const features = c.get(TELEGRAM_FEATURES);
  const managers = c.get(TELEGRAM_BOTS).managers();
  const has = (name: string) => features.all().some((f) => f.name === name);
  if (managers.length > 0 && !has('telegram-managed-bots')) features.add(managedBotsFeature(() => c.get(TELEGRAM_BOTS), managers));
  if ((cfg.users.track || cfg.chats.track) && !has('telegram-members')) {
    features.add(
      membersFeature({
        clock: c.get(CLOCK),
        ...(cfg.chats.track ? { chats: () => c.get(TELEGRAM_CHATS) } : {}),
        ...(cfg.users.track ? { users: () => c.get(TELEGRAM_USERS) } : {}),
      }),
    );
  }
  if (cfg.links.start && !has('telegram-links')) features.add(linksFeature({ links: () => c.get(TELEGRAM_LINKS) }));
  if (cfg.access.provider === 'db' && !has('telegram-roles')) {
    features.add(
      rolesFeature({
        provider: () => c.get(TELEGRAM_ROLES) as DbRoleProvider,
        users: () => c.get(TELEGRAM_USERS),
        adminRole: cfg.access.adminRole,
        grantable: cfg.access.grantable,
        onChange: async (ctx) => {
          await c.get(TELEGRAM_MENU).sync(ctx.bot);
        },
      }),
    );
  }
  // A project command `/version` wins over the built-in one.
  const claimsVersion = features.all().some((f) => Object.hasOwn(f.commands ?? {}, 'version'));
  if (!has('telegram-version') && !claimsVersion) {
    features.add(versionFeature({ stamp: app.config.section<Stamp>('stamp'), environment: app.config.env, adminRole: cfg.access.adminRole }));
  }
}

/** The runtime of the engine. */
function bindRuntime(app: App, cfg: TelegramConfig): void {
  app.singleton(TELEGRAM, (c) => {
    addBuiltins(app, cfg, c);
    return new TelegramRuntime({
      bots: c.get(TELEGRAM_BOTS),
      features: c.get(TELEGRAM_FEATURES),
      policy: c.get(TELEGRAM_ACCESS),
      roles: c.get(TELEGRAM_ROLES),
      sessions: () => c.get(TELEGRAM_SESSIONS).driver(),
      state: () => c.get(TELEGRAM_STATE).driver(),
      sender: c.get(TELEGRAM_SENDER),
      codec: c.get(TELEGRAM_CODEC),
      translator: () => c.get(TELEGRAM_TRANSLATOR),
      dedupe: () => c.get(TELEGRAM_DEDUPE),
      webhook: {
        path: cfg.webhook.path,
        ...(cfg.webhook.secret ? { secret: cfg.webhook.secret } : {}),
        ...(cfg.webhook.baseUrl ? { baseUrl: cfg.webhook.baseUrl } : {}),
        ...(cfg.webhook.maxConnections !== undefined ? { maxConnections: cfg.webhook.maxConnections } : {}),
        maxInFlight: cfg.webhook.maxInFlight,
      },
      sessionTtlMs: cfg.sessions.ttlMs,
      times: {
        confirmTtlMs: cfg.confirm.ttlMs,
        wizardTtlMs: cfg.wizards.ttlMs,
        loaderCadenceMs: cfg.loader.cadenceMs,
        loaderFloodCapMs: cfg.transport.floodCapSec * 1000,
      },
      leaseFor: (botId) => leader(`telegram.polling:${botId}`, c.get(DB)),
      polling: cfg.polling,
      clock: c.get(CLOCK),
      ...(cfg.users.track ? { users: () => c.get(TELEGRAM_USERS) } : {}),
      ...logOpt(app),
    });
  });
}

/** The menu, profile and release menu syncs. */
function bindMenus(app: App, cfg: TelegramConfig): void {
  const syncDeps = (c: Container) => ({
    api: (botId: number) => c.get(TELEGRAM_BOTS).api(botId),
    translator: () => c.get(TELEGRAM_TRANSLATOR),
    store: () => c.get(TELEGRAM_SESSIONS).driver(),
    hashTtlMs: cfg.menu.hashTtlMs,
  });
  app.singleton(TELEGRAM_MENU, (c) => {
    // The menu shows the commands of the built-in features too, also before the runtime starts.
    addBuiltins(app, cfg, c);
    return new MenuSync({
      ...syncDeps(c),
      features: c.get(TELEGRAM_FEATURES),
      policy: c.get(TELEGRAM_ACCESS),
      roles: c.get(TELEGRAM_ROLES),
      ...logOpt(app),
    });
  });
  app.singleton(TELEGRAM_PROFILE, (c) => new ProfileSync(syncDeps(c)));
  app.singleton(
    TELEGRAM_RELEASE_MENU,
    (c) =>
      new ReleaseMenuSync({
        release: app.config.section<Stamp>('stamp').release,
        lock: () => leader(RELEASE_MENU_LOCK, c.get(DB)),
        store: () => c.get(TELEGRAM_SESSIONS).driver(),
        bots: () => c.get(TELEGRAM_BOTS).list(),
        sync: (bot) => c.get(TELEGRAM_MENU).sync(bot),
        clock: c.get(CLOCK),
        recordTtlMs: cfg.menu.releaseTtlMs,
        ...logOpt(app),
      }),
  );
}

export const telegramProvider = provider({
  name: 'telegram',
  requires: ['kernel', 'db', 'http', 'queue', 'cache', 'i18n'],
  config: { section: 'telegram', schema: telegramConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<TelegramConfig>('telegram');
    const bots = staticBots(cfg, app.get(CONFIG).envFile);
    const tokens = Object.fromEntries(Object.entries(cfg.bots).map(([name, b]) => [name, b.token]));
    bindStores(app, cfg, bots, tokens);
    bindBots(app, cfg, bots);
    bindReach(app, cfg);
    bindRuntime(app, cfg);
    bindMenus(app, cfg);
  },
  boot(app) {
    const cfg = app.get(CONFIG).section<TelegramConfig>('telegram');
    const envFile = app.get(CONFIG).envFile;
    app.get(TELEGRAM_SESSIONS).checkDrivers();
    app.get(TELEGRAM_RATE_GATE).checkDrivers();
    app.get(TELEGRAM_STATE).checkDrivers();
    app.get(TELEGRAM_VAULT).checkDrivers();
    const fail = (key: string, reason: string, cause?: unknown) => bootError('telegram.config', { key, envFile, reason }, cause);
    const webhookBot = Object.entries(cfg.bots).find(([, b]) => b.transport === 'webhook');
    if (webhookBot && !cfg.webhook.secret) throw fail('telegram.webhook.secret', `is missing; bot "${webhookBot[0]}" uses a webhook`);
    if (cfg.vault.default === 'config') {
      const noToken = Object.entries(cfg.bots).find(([, b]) => b.token === undefined);
      if (noToken) throw fail(`telegram.bots.${noToken[0]}.token`, 'is missing; the config token vault reads tokens from config');
    }
    const vaults = new Set([cfg.vault.default, ...Object.keys(cfg.vault.drivers)]);
    if (vaults.has('secrets') && !app.has(SECRETS)) throw fail('telegram.vault.default', 'selects vault "secrets", which needs the secrets module');
    if (vaults.has('sealed')) {
      // The secrets module builds the box at boot only in a process with a sealing key; the vault always seals.
      try {
        app.get(SEALED_BOX);
      } catch (cause) {
        throw fail('telegram.vault.default', 'selects vault "sealed", which needs the secrets module with secrets.sealed and a sealing key', cause);
      }
    }
    if (app.has(PERMISSIONS)) for (const set of telegramPermissions) app.get(PERMISSIONS).register(set);
    // `auth` binds the fold hooks, the user data hooks and the users search in its register(), so every boot() sees them.
    if (app.has(ACCOUNT_FOLD_HOOKS)) app.get(ACCOUNT_FOLD_HOOKS).register(telegramFoldHook({ identityWeight: cfg.accounts.identityWeight }));
    if (app.has(USER_DATA)) app.get(USER_DATA).register(telegramUserDataHook);
    if (app.has(USER_SEARCH)) app.get(USER_SEARCH).addSearch(telegramUserSearch);
    // The menu sync of a release waits for the boot of the project, which adds its features.
    if (app.runs('jobs')) app.get(TELEGRAM_RELEASE_MENU).start(app.lifecycle.whenReady());
  },
  async shutdown(app) {
    unscheduleReach.get(app)?.();
    unscheduleReach.delete(app);
    await app.get(TELEGRAM_RELEASE_MENU).settled();
    await app.get(TELEGRAM).stop();
  },
});

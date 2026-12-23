import { fileURLToPath } from 'node:url';
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { DB, type Db, type DbConfig, UserDataHookRegistry } from '@launchwrighthq/db';
import { HTTP_GUARDS, RATE_POLICIES } from '@launchwrighthq/http';
import { ACCOUNTS, type App, CLOCK, CONFIG, type Container, defineEvent, LaunchwrightError, provider, type Token } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { SEALED_BOX } from '@launchwrighthq/secrets';
import { type AuthConfig, authConfig } from './config.mts';
import { authIdentityPermissions, authPermissions } from './permissions.mts';
import { AuthActivity, type EventSink } from './services/activity.mts';
import { type AudienceSettings, DEFAULT_AUDIENCE, namedAudiences } from './services/audiences.mts';
import { AuthService } from './services/auth.mts';
import { DbChallengeStore } from './services/challenges.mts';
import { ConsoleKindRegistry, OPERATOR_KIND } from './services/console-kinds.mts';
import { type ConsoleLimit, ConsoleLinkService } from './services/console-links.mts';
import { ConsoleSessionService } from './services/console-sessions.mts';
import { DeviceService } from './services/devices.mts';
import { FoldHookRegistry, rbacFoldHook } from './services/fold-hooks.mts';
import { InitDataBotRegistry } from './services/init-data-bots.mts';
import { permissionGuard, requestTenant, sessionGuardFor } from './services/guard.mts';
import { LinkTokenService } from './services/link-tokens.mts';
import { erasurePurgeJob } from './jobs/erasure-purge.job.mts';
import { purgeJob } from './jobs/purge.job.mts';
import { AccountLinker } from './services/linker.mts';
import { assertMailFeaturesOff } from './services/mail-rule.mts';
import { AccountMerger } from './services/merger.mts';
import { limitAttempt } from './services/rate.mts';
import { AuthMethodManager } from './services/methods.mts';
import { mailPeer, notifyPeer, type PeerMailManager, queuePeer, telegramMiniAppPeer } from './services/peers.mts';
import { authRecipients } from './services/recipients.mts';
import { SecondFactorManager } from './services/second-factor.mts';
import { SessionService, type SessionSettings } from './services/sessions.mts';
import { TotpService } from './services/totp.mts';
import { UserCreatedHookRegistry } from './services/user-created-hooks.mts';
import { UserDataService } from './services/user-data.mts';
import { auditUserDataHook, authUserDataHook, ERASED } from './services/user-data-hooks.mts';
import { UserListFilters, UserRepository } from './services/users.mts';
import { VisitorService } from './services/visitors.mts';
import {
  ACCOUNT_LINKER,
  ACCOUNT_MERGER,
  AUTH,
  AUTH_ACTIVITY,
  AUTH_EVENT_SINK,
  AUTH_FOLD_HOOKS,
  AUTH_METHODS,
  AUTH_SECOND_FACTORS,
  AUTH_USER_DATA_HOOKS,
  CONSOLE_KINDS,
  CONSOLE_LINKS,
  CONSOLE_SESSIONS,
  DEVICES,
  INIT_DATA_BOTS,
  LINK_TOKENS,
  SESSIONS,
  TOTP,
  USER_CREATED_HOOKS,
  USER_DATA_SERVICE,
  USER_LIST_FILTERS,
  USERS,
  VISITORS,
} from './tokens.mts';

/** The mail templates of auth: `auth.magic-link` (`url`, `minutes`), `auth.email-otp` (`code`, `minutes`) and `auth.email-code-link` (`code`, `url`, `minutes`). */
export const AUTH_MAIL_TEMPLATES = fileURLToPath(new URL('../mail/', import.meta.url));

/** The schedule name of job `auth.purge`: daily at 03:17. */
const PURGE_SCHEDULE = 'auth.purge';
const PURGE_CRON = '17 3 * * *';

/** The schedule name of job `auth.erasure_purge`: daily at 03:47. */
const ERASURE_PURGE_SCHEDULE = 'auth.erasure_purge';
const ERASURE_PURGE_CRON = '47 3 * * *';

/** The schedule of job `auth.purge` per app, removed at the shutdown of that app. */
const unschedulePurge = new WeakMap<App, () => void>();

/** The `MAIL` token of each app that has the `mail` module, set at boot. */
const mailTokens = new WeakMap<App, Token<PeerMailManager>>();

/**
 * Binds `AUTH`, `AUTH_METHODS`, `SESSIONS`, `USERS`, `TOTP`, `AUTH_SECOND_FACTORS`, `DEVICES`,
 * `USER_LIST_FILTERS`, `VISITORS`, `LINK_TOKENS`, `ACCOUNT_LINKER`, `ACCOUNT_MERGER`, `AUTH_FOLD_HOOKS` (with the hook
 * of `rbac`), `AUTH_USER_DATA_HOOKS` (with the hooks of `auth` and `audit`), `USER_CREATED_HOOKS`, `USER_DATA_SERVICE`,
 * `AUTH_ACTIVITY`, `AUTH_EVENT_SINK`, `CONSOLE_KINDS` (with the kind `operator` on the audience
 * `default`), `CONSOLE_LINKS`, `CONSOLE_SESSIONS` and `ACCOUNTS` of the kernel. It adds the leaves of `auth`
 * and the session guard and the permission guard to `HTTP_GUARDS` (after the guards that an
 * earlier provider bound). A bad audience of `auth.sessions.audiences` fails with `auth.config`. Boot builds every configured method and second factor, so a missing
 * key fails boot with its key, adds the auth mail templates to `MAIL`, sends the events to the
 * queue outbox and schedules jobs `auth.purge` and `auth.erasure_purge` when the app has the
 * queue. Without the `mail` module, boot fails with `auth.mail.missing` while a mail feature is on.
 */
export const authProvider = provider({
  name: 'auth',
  requires: ['kernel', 'db', 'rbac', 'audit', 'secrets', 'cache'],
  config: { section: 'auth', schema: authConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<AuthConfig>('auth');
    const settings = sessionSettings(cfg);
    app.get(PERMISSIONS).register(authPermissions);
    app.get(PERMISSIONS).register(authIdentityPermissions);
    if (!app.has(AUTH_EVENT_SINK)) app.instance(AUTH_EVENT_SINK, busSink(app));
    if (!app.has(AUTH_FOLD_HOOKS)) app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(rbacFoldHook));
    if (!app.has(USER_LIST_FILTERS)) app.instance(USER_LIST_FILTERS, new UserListFilters());
    if (!app.has(USER_CREATED_HOOKS)) app.instance(USER_CREATED_HOOKS, new UserCreatedHookRegistry());
    if (!app.has(INIT_DATA_BOTS)) app.instance(INIT_DATA_BOTS, new InitDataBotRegistry());
    if (!app.has(AUTH_USER_DATA_HOOKS)) app.instance(AUTH_USER_DATA_HOOKS, new UserDataHookRegistry<Db>().register(authUserDataHook).register(auditUserDataHook));
    app.singleton(
      USER_DATA_SERVICE,
      (c) => new UserDataService({ db: c.get(DB), hooks: c.get(AUTH_USER_DATA_HOOKS), clock: c.get(CLOCK), graceDays: c.get(CONFIG).section<DbConfig>('db').softDelete.graceDays }),
    );
    app.singleton(AUTH_ACTIVITY, (c) => new AuthActivity(c.get(DB), () => c.get(AUTH_EVENT_SINK)));
    app.singleton(AUTH_METHODS, (c) => new AuthMethodManager(cfg.methods, c));
    app.singleton(AUTH_SECOND_FACTORS, (c) => new SecondFactorManager({ default: cfg.secondFactor.default, drivers: cfg.secondFactor.drivers }, c));
    app.singleton(USERS, (c) => new UserRepository(c.get(DB), c.get(CLOCK), cfg.identities.onePerProvider, cfg.identities.many));
    // The api module reads it, so the keys and tokens of a blocked, deleted or merged user stop
    // working. A merged user is a tombstone, so it reads as deleted.
    app.singleton(ACCOUNTS, (c) => ({
      async status(tenantId: string, userId: string) {
        const user = await c.get(USERS).find(tenantId, userId);
        if (user === undefined || user.status === 'merged' || user.status === ERASED) return 'deleted';
        return user.status === 'blocked' ? 'blocked' : 'active';
      },
    }));
    app.singleton(SESSIONS, (c) => new SessionService(c.get(DB), settings, { rbac: c.get(RBAC), audit: c.get(AUDIT), activity: c.get(AUTH_ACTIVITY), clock: c.get(CLOCK) }));
    app.singleton(DEVICES, (c) => new DeviceService(c.get(DB), { touchMs: cfg.devices.touchMs, defaultTimezone: cfg.timezone.default, appVersionMax: cfg.devices.appVersionMax }, c.get(AUTH_FOLD_HOOKS), c.get(CLOCK)));
    app.singleton(
      VISITORS,
      (c) =>
        new VisitorService(c.get(DB), { ...cfg.visitors, secret: cfg.secret }, { hooks: c.get(AUTH_FOLD_HOOKS), activity: c.get(AUTH_ACTIVITY), clock: c.get(CLOCK) }),
    );
    app.singleton(LINK_TOKENS, (c) => new LinkTokenService(c.get(DB), cfg.linkTokens.ttl, c.get(CLOCK)));
    const consoleKinds = new ConsoleKindRegistry(settings.audiences, cfg.sessions).register({ name: OPERATOR_KIND, audience: DEFAULT_AUDIENCE });
    app.instance(CONSOLE_KINDS, consoleKinds);
    const limit = (c: Container): ConsoleLimit => (req, bucket, rate, key) =>
      limitAttempt({ cache: () => c.get(CACHE), policies: () => (c.has(RATE_POLICIES) ? c.get(RATE_POLICIES) : undefined), config: cfg }, req, bucket, rate, key, c.get(CLOCK).now());
    app.singleton(CONSOLE_LINKS, (c) => new ConsoleLinkService(c.get(DB), consoleKinds, { limit: limit(c), clock: c.get(CLOCK) }));
    app.singleton(
      CONSOLE_SESSIONS,
      (c) => new ConsoleSessionService(c.get(DB), { kinds: consoleKinds, links: c.get(CONSOLE_LINKS), sessions: c.get(SESSIONS), audit: c.get(AUDIT), limit: limit(c) }),
    );
    app.singleton(
      ACCOUNT_MERGER,
      (c) =>
        new AccountMerger(c.get(DB), {
          hooks: c.get(AUTH_FOLD_HOOKS),
          sessions: c.get(SESSIONS),
          activity: c.get(AUTH_ACTIVITY),
          ...cfg.identities,
          clock: c.get(CLOCK),
        }),
    );
    app.singleton(
      ACCOUNT_LINKER,
      (c) =>
        new AccountLinker(c.get(DB), {
          users: c.get(USERS),
          merger: c.get(ACCOUNT_MERGER),
          activity: c.get(AUTH_ACTIVITY),
          ...cfg.identities,
          clock: c.get(CLOCK),
        }),
    );
    app.singleton(
      TOTP,
      (c) => new TotpService(c.get(DB), { issuer: cfg.totp.issuer, trustMs: cfg.totp.trustMs, secret: cfg.secret }, { box: () => c.get(SEALED_BOX), audit: c.get(AUDIT), clock: c.get(CLOCK) }),
    );
    app.singleton(
      AUTH,
      (c) =>
        new AuthService({
          db: c.get(DB),
          config: cfg,
          methods: c.get(AUTH_METHODS),
          users: c.get(USERS),
          sessions: c.get(SESSIONS),
          totp: c.get(TOTP),
          factors: c.get(AUTH_SECOND_FACTORS),
          devices: c.get(DEVICES),
          visitors: c.get(VISITORS),
          linkTokens: c.get(LINK_TOKENS),
          activity: c.get(AUTH_ACTIVITY),
          challenges: new DbChallengeStore(c.get(DB)),
          rbac: c.get(RBAC),
          audit: c.get(AUDIT),
          mail: () => c.get(mailTokenOf(app)),
          cache: () => c.get(CACHE),
          policies: () => (c.has(RATE_POLICIES) ? c.get(RATE_POLICIES) : undefined),
          clock: c.get(CLOCK),
          userCreated: c.get(USER_CREATED_HOOKS),
        }),
    );
    const prior = app.has(HTTP_GUARDS) ? app.get(HTTP_GUARDS) : [];
    app.instance(HTTP_GUARDS, [...prior, sessionGuardFor(() => consoleKinds.audienceNames()), permissionGuard]);
  },
  async boot(app) {
    app.get(AUTH_METHODS).checkDrivers();
    app.get(AUTH_SECOND_FACTORS).checkDrivers();
    await bindMail(app);
    await bindRecipients(app);
    await bindQueue(app);
    await bindMiniAppBots(app);
  },
  shutdown(app) {
    unschedulePurge.get(app)?.();
    unschedulePurge.delete(app);
  },
});

/**
 * The settings of `SessionService`. A bad audience of `auth.sessions.audiences` throws `auth.config`.
 * The audience record is shared with `CONSOLE_KINDS`, which adds the audiences of the console kinds.
 */
function sessionSettings(cfg: AuthConfig): SessionSettings & { audiences: Record<string, AudienceSettings> } {
  const { cookie, idleMs, absoluteMs, touchMs, shortMs } = cfg.sessions;
  return {
    cookie,
    idleMs,
    absoluteMs,
    touchMs,
    shortMs,
    impersonationIdleMs: cfg.impersonation.idleMs,
    impersonationAbsoluteMs: cfg.impersonation.absoluteMs,
    audiences: namedAudiences(cfg.sessions),
  };
}

/**
 * With the `mail` module, adds the auth templates to `MAIL`. `mail` is an optional peer: without
 * the package or the module, boot fails with `auth.mail.missing` while a mail feature is on.
 */
async function bindMail(app: App): Promise<void> {
  const mail = await mailPeer();
  if (mail === undefined || !app.has(mail.MAIL)) {
    assertMailFeaturesOff(app.get(CONFIG).section<AuthConfig>('auth'), app.get(CONFIG).envFile);
    return;
  }
  mailTokens.set(app, mail.MAIL);
  app.get(mail.MAIL).addTemplateDir(AUTH_MAIL_TEMPLATES);
}

/** The `MAIL` token that boot found. Boot refuses a mail feature without `mail`, so a miss is a bug. */
function mailTokenOf(app: App): Token<PeerMailManager> {
  const token = mailTokens.get(app);
  if (token === undefined) throw new LaunchwrightError('auth.mail.missing', 'The app has no mail module', { context: { module: 'auth' } });
  return token;
}

const sinks = new WeakSet<EventSink>();

/** The sink without a queue: the kernel event bus, whose handlers run after `tx` commits. */
function busSink(app: App): EventSink {
  const sink: EventSink = (tx, name, payload) => app.events.emit(defineEvent(name), payload, { tx });
  sinks.add(sink);
  return sink;
}

/**
 * When `telegram` binds `MINIAPP_BOTS` (with `telegram.managed.enabled`), registers it as the
 * resolver `telegram.managed` of `INIT_DATA_BOTS`: the Mini App of the bot of an active lease signs
 * in by Telegram's signature. `telegram` is an optional peer, so a missing package is not an error.
 */
async function bindMiniAppBots(app: App): Promise<void> {
  const telegram = await telegramMiniAppPeer();
  const resolver = telegram?.MINIAPP_BOTS;
  if (resolver === undefined || !app.has(resolver)) return;
  app.get(INIT_DATA_BOTS).register({ name: 'telegram.managed', allows: (tenantId, botId) => app.get(resolver).allows(tenantId, botId) });
}

/**
 * With the `queue` module and its `OUTBOX`, the events of `auth` go to the outbox in the
 * transaction of each change (unless the project bound its own `AUTH_EVENT_SINK`), and job
 * `auth.purge` runs daily.
 */
async function bindQueue(app: App): Promise<void> {
  const queue = await queuePeer();
  if (queue === undefined) return;
  if (app.has(queue.OUTBOX) && sinks.has(app.get(AUTH_EVENT_SINK))) {
    app.instance(AUTH_EVENT_SINK, (tx, name, payload, tenantId) => queue.writeOutbox(tx, { name, payload, tenantId }).then(() => undefined));
  }
  if (!app.has(queue.QUEUE)) return;
  const stopPurge = queue.schedule(PURGE_SCHEDULE, PURGE_CRON, purgeJob);
  const stopErasurePurge = queue.schedule(ERASURE_PURGE_SCHEDULE, ERASURE_PURGE_CRON, erasurePurgeJob);
  unschedulePurge.set(app, () => {
    stopPurge();
    stopErasurePurge();
  });
}

/**
 * When `notify` is installed, joins the auth resolver (email, Telegram chat id, locale) to the
 * `RECIPIENTS` binding that is there (the notify default, a project resolver, or another module's).
 * It also binds `NOTIFY_ACCOUNTS`: the users' time zones (`timezoneOf`, `timezonesOf`) for the send window, the
 * device list, and the visitor of a request. `notify` is an optional peer, so a missing package
 * is not an error.
 */
async function bindRecipients(app: App): Promise<void> {
  const notify = await notifyPeer();
  if (notify === undefined || !app.has(notify.RECIPIENTS)) return;
  const prior = app.get(notify.RECIPIENTS);
  app.instance(notify.RECIPIENTS, notify.combineResolvers(prior, authRecipients(app.get(DB))));
  app.instance(notify.NOTIFY_ACCOUNTS, {
    timezoneOf: (tenantId, userId) => app.get(DEVICES).timezoneOf(tenantId, userId),
    timezonesOf: (tenantId, userIds) => app.get(DEVICES).timezonesOf(tenantId, userIds),
    devices: async (tenantId, userId) =>
      (await app.get(DEVICES).list(tenantId, userId)).map((d) => ({ id: d.id, name: d.name, surface: d.surface, browser: d.browser, os: d.os, lastSeenAt: d.lastSeenAt })),
    async visitorOf(ctx) {
      const tenantId = requestTenant(ctx);
      const visitors = ctx.get(VISITORS);
      const cookie = visitors.cookieOf(ctx.req);
      if (tenantId === undefined || cookie === undefined) return undefined;
      return (await visitors.find(tenantId, cookie))?.id;
    },
  });
}

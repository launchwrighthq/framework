// A runtime of two config bots over the fake Bot API, without an app. Tests that need the provider
// boot an app instead.
import type { Db } from '@launchwrighthq/db';
import type { Logger } from '@launchwrighthq/kernel';
import { FakeTokenVault } from '../../src/bots/drivers/vault/fake.mts';
import { BotRegistry, type StaticBot } from '../../src/bots/services/registry.mts';
import { FakeRateGate } from '../../src/drivers/rate-gate/fake.mts';
import { FakeSessionStore } from '../../src/drivers/session/fake.mts';
import { FakeStateStore } from '../../src/drivers/state/fake.mts';
import { ConfigRoleProvider, DefaultAccessPolicy, type RoleProvider } from '../../src/engine/services/access.mts';
import { CallbackCodec } from '../../src/engine/services/callback.mts';
import type { BotRef, EngineTimes, RefusalMode } from '../../src/engine/services/context.mts';
import { type FeatureDef, FeatureRegistry } from '../../src/engine/services/feature.mts';
import { TelegramRuntime } from '../../src/engine/services/runtime.mts';
import { type Clock, Sender, type SendLimits } from '../../src/engine/services/sender.mts';
import { PlainTranslator } from '../../src/engine/services/translator.mts';
import { type InboundDedupe, type Lease, MemoryInboundDedupe } from '../../src/engine/services/transport.mts';
import { MenuSync } from '../../src/menu/services/menu-sync.mts';
import { type ReaderLocaleResolver, readerLocale } from '../../src/services/locale.mts';
import type { BotUserStore } from '../../src/services/users.mts';
import { FAKE_API_URL, FakeBotApi } from '../../src/testing/index.mts';

export const MASTER = 'm'.repeat(40);
export const BOT_A = { id: 111111, token: '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', name: 'brand' };
export const BOT_B = { id: 222222, token: '222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', name: 'manager' };
export const ADMIN_ID = 9001;

export interface Harness {
  api: FakeBotApi;
  vault: FakeTokenVault;
  sessions: FakeSessionStore;
  state: FakeStateStore;
  gate: FakeRateGate;
  sender: Sender;
  features: FeatureRegistry;
  registry: BotRegistry;
  runtime: TelegramRuntime;
  codec: CallbackCodec;
  menu: MenuSync;
  roles: ConfigRoleProvider;
  translator: PlainTranslator;
}

export interface HarnessOptions {
  features?: FeatureDef[];
  db?: Db;
  dedupe?: InboundDedupe;
  limits?: Partial<SendLimits>;
  clock?: Clock;
  lease?: (botId: number) => Lease;
  dict?: Record<string, Record<string, string>>;
  bots?: StaticBot[];
  /** The bot users table: the runtime records private chats in it. */
  users?: BotUserStore;
  /** Runs after the registry adds or adopts a bot. */
  onAdded?: (bot: BotRef) => Promise<void>;
  /** The role provider of the runtime. Default: config roles with `admin` for ADMIN_ID. */
  roles?: RoleProvider;
  /** The polling options of the runtime, over the fast defaults. */
  polling?: { rescanMs?: number };
  /** The engine defaults of config section `telegram`. */
  times?: EngineTimes;
  /** What a refused actor sees. */
  refusals?: RefusalMode;
  /** The language resolver of the project. */
  locale?: ReaderLocaleResolver;
  /** The tokens of config bots, by name. */
  tokens?: Record<string, string>;
  log?: Logger;
}

export function harness(opts: HarnessOptions = {}): Harness {
  const api = new FakeBotApi();
  const vault = new FakeTokenVault({ [BOT_A.id]: BOT_A.token, [BOT_B.id]: BOT_B.token });
  const sessions = new FakeSessionStore();
  const stateClock = opts.clock;
  const state = new FakeStateStore({}, stateClock ? { now: () => stateClock.now() } : {});
  const gate = new FakeRateGate();
  // Fast limits by default, so a test that sends twice to one chat waits about a millisecond, not a
  // second. The sender keeps the real clock, so that millisecond resolves even under a fake clock;
  // a fake clock drives only the state TTL and the poller, never a rate sleep.
  const limits = { perChatPerSec: 1000, perBotPerSec: 1000, perGroupPerMin: 100_000, serverBackoffMs: 1, ...opts.limits };
  const sender = new Sender({ gate: () => gate, limits });
  const features = new FeatureRegistry();
  features.add(...(opts.features ?? []));
  const registry = new BotRegistry({
    static: opts.bots ?? [
      { name: BOT_A.name, id: BOT_A.id, username: 'brand_bot', transport: 'webhook', manager: false },
      { name: BOT_B.name, id: BOT_B.id, username: 'manager_bot', transport: 'polling', manager: true },
    ],
    vault: () => vault,
    ...(opts.tokens ? { tokens: opts.tokens } : {}),
    ...(opts.db ? { db: () => opts.db } : {}),
    api: { apiUrl: FAKE_API_URL, fetch: api.fetch },
    ...(opts.onAdded ? { onAdded: opts.onAdded } : {}),
  });
  const codec = new CallbackCodec(() => sessions);
  const roles = new ConfigRoleProvider({ defaultRoles: ['user'], roles: { admin: [ADMIN_ID] }, permissions: { admin: ['telegram.bots.write'] } }, (opts.bots ?? [BOT_A, BOT_B]).map((b) => b.id));
  const translator = new PlainTranslator(opts.dict ?? { en: { 'cmd.start': 'Start', 'cmd.admin': 'Admin' }, ru: { 'cmd.start': 'Старт', 'cmd.admin': 'Админ' } });
  const dedupe = opts.dedupe ?? new MemoryInboundDedupe();
  const locales = { state, translator, ...(opts.locale ? { resolver: opts.locale } : {}) };
  const menu = new MenuSync({
    api: (id) => registry.api(id),
    features,
    policy: new DefaultAccessPolicy(),
    roles: opts.roles ?? roles,
    translator: () => translator,
    store: () => sessions,
    readerLocale: (bot, userId) => readerLocale(locales, { bot, userId }),
  });
  const runtime = new TelegramRuntime({
    bots: registry,
    features,
    policy: new DefaultAccessPolicy(),
    roles: opts.roles ?? roles,
    sessions: () => sessions,
    state: () => state,
    sender,
    codec,
    translator: () => translator,
    dedupe: () => dedupe,
    webhook: { secret: MASTER, baseUrl: 'https://api.example.com', path: '/tg/bots' },
    sessionTtlMs: 3_600_000,
    ...(opts.times ? { times: opts.times } : {}),
    ...(opts.refusals ? { refusals: opts.refusals } : {}),
    locale: () => opts.locale,
    syncMenu: (bot, actor) => menu.syncChat(bot, actor),
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.lease ? { leaseFor: opts.lease } : {}),
    polling: { timeoutSec: 0, standbyMs: 10, idleMs: 5, rescanMs: 0, ...opts.polling },
    ...(opts.clock && 'date' in opts.clock ? { clock: opts.clock as Clock & { date(): Date } } : {}),
    ...(opts.users ? { users: () => opts.users as BotUserStore } : {}),
  });
  return { api, vault, sessions, state, gate, sender, features, registry, runtime, codec, menu, roles, translator };
}

/** A lease held by one holder at a time, in memory. */
export function memoryLease(): (botId: number) => Lease {
  const held = new Set<number>();
  return (botId) => {
    let mine = false;
    return {
      get held() {
        return mine;
      },
      async acquire() {
        if (mine) return true;
        if (held.has(botId)) return false;
        held.add(botId);
        mine = true;
        return true;
      },
      async release() {
        if (mine) held.delete(botId);
        mine = false;
      },
    };
  };
}

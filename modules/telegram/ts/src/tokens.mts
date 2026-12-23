// The container tokens of `telegram`.
import { token } from '@launchwrighthq/kernel';
import type { ManagedBotManager } from './bots/services/manager.mts';
import type { ManagedBotRegistry } from './bots/services/managed-hooks.mts';
import type { ManagedBotSync } from './bots/services/managed-sync.mts';
import type { BotRegistry } from './bots/services/registry.mts';
import type { BotSync } from './bots/services/sync.mts';
import type { AccessPolicy, RoleProvider } from './engine/services/access.mts';
import type { FetchFn } from './engine/services/api.mts';
import type { CallbackCodec } from './engine/services/callback.mts';
import type { FeatureRegistry } from './engine/services/feature.mts';
import type { TelegramRuntime } from './engine/services/runtime.mts';
import type { Sender } from './engine/services/sender.mts';
import type { Translator } from './engine/services/translator.mts';
import type { InboundDedupe } from './engine/services/transport.mts';
import type { MenuSync } from './menu/services/menu-sync.mts';
import type { ProfileSync } from './menu/services/profile-sync.mts';
import type { ReleaseMenuSync } from './menu/services/release-sync.mts';
import type { AdminAlertSinkFactory } from './services/alert.mts';
import type { BlockedSet } from './services/blocked.mts';
import type { RateGateManager, SessionManager, StateManager, VaultManager } from './services/managers.mts';
import type { ChatStore } from './services/chats.mts';
import type { TelegramLinks } from './services/links.mts';
import type { ReachProbe } from './services/reach.mts';
import type { ReaderLocaleResolver } from './services/locale.mts';
import type { BotUserStore } from './services/users.mts';

/** The runtime: webhook entry, pollers, routers. */
export const TELEGRAM = token<TelegramRuntime>('telegram');
/** The bot registry (config, db and managed bots). */
export const TELEGRAM_BOTS = token<BotRegistry>('telegram.bots');
/** The `fetch` of every Bot API call. Unbound, the calls use the global `fetch`. A test binds a fake Bot API here. */
export const TELEGRAM_FETCH = token<FetchFn>('telegram.fetch');
/** The features of the project. Add with `app.get(TELEGRAM_FEATURES).add(feature)`. */
export const TELEGRAM_FEATURES = token<FeatureRegistry>('telegram.features');
/** The outbound sender with the rate gate. A `notify` channel driver uses `deliver`. */
export const TELEGRAM_SENDER = token<Sender>('telegram.sender');
export const TELEGRAM_SESSIONS = token<SessionManager>('telegram.sessions');
export const TELEGRAM_RATE_GATE = token<RateGateManager>('telegram.rateGate');
/** The keyed state store behind a button: `memory`, `db`, `redis` or `fake`. */
export const TELEGRAM_STATE = token<StateManager>('telegram.state');
export const TELEGRAM_VAULT = token<VaultManager>('telegram.vault');
/** The access policy of the gate, the menu and /help. */
export const TELEGRAM_ACCESS = token<AccessPolicy>('telegram.access');
/** Where roles come from. Default: config `telegram.access`. */
export const TELEGRAM_ROLES = token<RoleProvider>('telegram.roles');
export const TELEGRAM_TRANSLATOR = token<Translator>('telegram.translator');
/** The language of a reader as the project knows it. Unbound by default. A project binds it, and the engine and the menu sync ask it first. */
export const TELEGRAM_LOCALE = token<ReaderLocaleResolver>('telegram.locale');
export const TELEGRAM_CODEC = token<CallbackCodec>('telegram.codec');
export const TELEGRAM_DEDUPE = token<InboundDedupe>('telegram.dedupe');
export const TELEGRAM_MENU = token<MenuSync>('telegram.menu');
export const TELEGRAM_PROFILE = token<ProfileSync>('telegram.profile');
/** The menu sync of every bot once per release id, at boot. `settled()` gives the outcome. */
export const TELEGRAM_RELEASE_MENU = token<ReleaseMenuSync>('telegram.releaseMenu');
/** The chats that blocked a bot. The sender adds a chat on a 403 `blocked` answer. */
export const TELEGRAM_BLOCKED = token<BlockedSet>('telegram.blocked');
/** The bot users table: record, link to an app user, page per tenant and bot. */
export const TELEGRAM_USERS = token<BotUserStore>('telegram.users');
/** The group chats and channels of each bot, and their bindings to a subject. */
export const TELEGRAM_CHATS = token<ChatStore>('telegram.chats');
/** One-time deep links: `mint(userId, botId)`. */
export const TELEGRAM_LINKS = token<TelegramLinks>('telegram.links');
/** The reach probe of job `telegram.reach_probe`. */
export const TELEGRAM_REACH = token<ReachProbe>('telegram.reach');
/** The webhook, menu and profile duties of a bot that the registry adds or adopts. */
export const TELEGRAM_BOT_SYNC = token<BotSync>('telegram.botSync');
/** Makes an `AdminAlertSink` with the mute window of config `telegram.alerts.windowMs`, the state store, the clock and the log. */
export const TELEGRAM_ALERTS = token<AdminAlertSinkFactory>('telegram.alerts');
/** The hooks, lease owners and commands of managed bots. Register them in `register()` or `boot()`. */
export const TELEGRAM_MANAGED_HOOKS = token<ManagedBotRegistry>('telegram.managedHooks');
/** The managed bot manager: the pool, the leases, activation and the send path of a leased bot. */
export const TELEGRAM_MANAGED = token<ManagedBotManager>('telegram.managed');
/** The `getMe` sync of managed bots of job `telegram.managed_sync`. */
export const TELEGRAM_MANAGED_SYNC = token<ManagedBotSync>('telegram.managedSync');

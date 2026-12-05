// What `NotifyService` reads from the app, as one explicit object. `notifyDeps` builds it from a
// container. Each field is a function: a module may bind `RECIPIENTS` or the clock after notify
// is built, and boot rebinds `RECIPIENTS` with the telegram resolver.
import { DB, type Db } from '@launchwrighthq/db';
import { type Messages, MESSAGES } from '@launchwrighthq/i18n';
import { CLOCK, type Clock, CONFIG, type Container, type EventBus, EVENTS, LOGGER, type Logger, systemClock } from '@launchwrighthq/kernel';
import { MAIL } from '@launchwrighthq/mail';
import { QUEUE, type QueueManager } from '@launchwrighthq/queue';
import { type PermissionRegistry, PERMISSIONS, RBAC, type RbacService } from '@launchwrighthq/rbac';
import { NOTIFY_ACCOUNTS, type NotifyAccounts, RECIPIENTS } from '../tokens.mts';
import type { ChannelManager } from './channels.mts';
import { noAddresses, type RecipientResolver } from './recipients.mts';

export interface NotifyDeps {
  /** The channel drivers of config `notify.drivers` and of `extend()`. */
  channels: ChannelManager;
  db: () => Db;
  queue: () => QueueManager;
  clock: () => Clock;
  /** Default: `noAddresses`. */
  resolver: () => RecipientResolver;
  /** The account module (`auth`): time zones for the send window. Undefined without it. */
  accounts: () => NotifyAccounts | undefined;
  /** Read only for a type with a permission. */
  rbac: () => RbacService;
  permissions: () => PermissionRegistry;
  /** The translations of `ctx.t()`. Undefined without the `i18n` module. */
  messages: () => Messages | undefined;
  /** True when the `mail` module is in the app: the `email` channel needs it. */
  hasMail: () => boolean;
  /** The env file that a boot error names. */
  envFile: () => string;
  log: () => Logger | undefined;
  /** The bus that gets the preference, quiet window, mute and subscription events. Default: none. */
  events?: () => Pick<EventBus, 'emit'> | undefined;
}

/** The deps of `NotifyService` from the bindings of `container`. */
export function notifyDeps(container: Container, channels: ChannelManager): NotifyDeps {
  return {
    channels,
    db: () => container.get(DB),
    queue: () => container.get(QUEUE),
    clock: () => container.getOr(CLOCK, systemClock),
    resolver: () => container.getOr(RECIPIENTS, noAddresses),
    accounts: () => container.getOr(NOTIFY_ACCOUNTS, undefined),
    rbac: () => container.get(RBAC),
    permissions: () => container.get(PERMISSIONS),
    messages: () => container.getOr(MESSAGES, undefined),
    hasMail: () => container.has(MAIL),
    envFile: () => (container.has(CONFIG) ? container.get(CONFIG).envFile : '.env'),
    log: () => container.getOr(LOGGER, undefined),
    events: () => container.getOr(EVENTS, undefined),
  };
}

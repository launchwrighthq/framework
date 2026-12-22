import { type App, CONFIG, provider } from '@launchwrighthq/kernel';
import { ACCOUNT_FOLD_HOOKS, USER_DATA } from '@launchwrighthq/db';
import { type EventEnvelope, OUTBOX, schedule } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type NotifyConfig, notifyConfig } from './config.mts';
import { dailyDigestJob, hourlyDigestJob } from './jobs/digest.job.mts';
import { receiptsJob } from './jobs/receipts.job.mts';
import { retentionJob } from './jobs/retention.job.mts';
import { notifyPermissions } from './permissions.mts';
import { notifyFoldHook } from './services/fold-hook.mts';
import { notifyUserDataHook } from './services/user-data-hook.mts';
import { NEW_DEVICE_TYPE, newDeviceNotification } from './services/new-device.mts';
import { ChannelManager } from './services/channels.mts';
import { notifyDeps, NotifyService } from './services/notify.mts';
import { combineResolvers, noAddresses } from './services/recipients.mts';
import { telegramRecipientResolver, telegramSenderBridge } from './services/telegram-sender.mts';
import { NOTIFY, NOTIFY_ACCOUNTS, NOTIFY_TELEGRAM_SENDER, RECIPIENTS } from './tokens.mts';

/**
 * The outbox event of `auth` for a sign-in on a device that the user did not have. Notify reads it
 * by name: `auth` loads notify as an optional peer, so notify cannot import the constant of `auth`.
 */
export const AUTH_DEVICE_NEW_EVENT = 'auth.device_new';

/** The outbox event of `auth` for an ended session, read by name for the same reason. */
export const AUTH_SESSION_ENDED_EVENT = 'auth.session_ended';

/** The end reasons after which the device keeps the user signed in, so the push rows stay. */
const KEEPS_DEVICE = new Set(['replaced', 'impersonation-stopped']);

interface SessionEndedEvent {
  userId: string;
  reason: string;
  deviceId?: string | null;
}

/** The payload fields of `auth.device_new` that the alert reads. */
interface DeviceNewEvent {
  userId: string;
  deviceId: string;
  place?: { ip?: string; city?: string; country?: string; device?: string };
}

/** The outbox listeners and schedule releases of each app, called at the shutdown of that app. */
const releases = new WeakMap<App, Array<() => void>>();

/**
 * Sends `auth.new-device` for an `auth.device_new` event. A user whose only device is this one (a
 * new user's first device) gets nothing. The dedupe subject is the device id, so a second delivery
 * of one event sends nothing more.
 */
async function onDeviceNew(app: App, env: EventEnvelope<DeviceNewEvent>): Promise<void> {
  const { userId, deviceId, place } = env.payload;
  const tenantId = env.tenant_id;
  if (tenantId !== null && app.has(NOTIFY_ACCOUNTS)) {
    const devices = await app.get(NOTIFY_ACCOUNTS).devices(tenantId, userId);
    if (devices.every((d) => d.id === deviceId)) return;
  }
  await app.get(NOTIFY).notify(
    NEW_DEVICE_TYPE,
    { deviceId, device: place?.device ?? null, city: place?.city ?? null, country: place?.country ?? null, ip: place?.ip ?? null },
    [userId],
    { tenantId },
  );
}

/**
 * Registers the `notify.*` leaves and binds `NOTIFY` and a default `RECIPIENTS` (no addresses). A
 * module that requires `notify` adds its types in its own `register()`, and `auth` or `telegram`
 * bind `RECIPIENTS`. Boot builds every channel that the config or a definition names (a missing key
 * fails with the key named) and registers the digest, receipt and retention schedules. When the `telegram`
 * module is installed, the `telegram` channel sends through `TELEGRAM_SENDER`
 * (`NOTIFY_TELEGRAM_SENDER`), and `RECIPIENTS` also asks the bot users table of telegram for chat
 * ids. `telegram` does not import notify, so notify binds the telegram resolver.
 *
 * When `auth` binds `USER_DATA`, boot registers the notify user data hook. When `auth` binds
 * `ACCOUNT_FOLD_HOOKS`, boot registers the notify fold hook, the type
 * `auth.new-device` and its outbox listener (config `notify.alerts.newDevice`). `auth` binds
 * `NOTIFY_ACCOUNTS` (time zones, devices, visitors).
 */
export const notifyProvider = provider({
  name: 'notify',
  requires: ['kernel', 'db', 'queue', 'rbac'],
  config: { section: 'notify', schema: notifyConfig },
  register(app) {
    app.get(PERMISSIONS).register(notifyPermissions);
    const cfg = app.get(CONFIG).section<NotifyConfig>('notify');
    app.singleton(NOTIFY, (c) => new NotifyService(cfg, notifyDeps(c, new ChannelManager(cfg, c))));
    app.singleton(RECIPIENTS, () => noAddresses);
  },
  async boot(app) {
    const cfg = app.get(CONFIG).section<NotifyConfig>('notify');
    const bridge = await telegramSenderBridge(app);
    if (bridge !== undefined) app.instance(NOTIFY_TELEGRAM_SENDER, bridge);
    const telegramRecipients = await telegramRecipientResolver(app);
    if (telegramRecipients !== undefined) app.instance(RECIPIENTS, combineResolvers(app.get(RECIPIENTS), telegramRecipients));
    const notify = app.get(NOTIFY);
    const held: Array<() => void> = [];
    releases.set(app, held);
    // `auth` binds the fold hooks and the user data hooks in its register(), so every boot() sees them.
    if (app.has(USER_DATA)) app.get(USER_DATA).register(notifyUserDataHook);
    if (app.has(ACCOUNT_FOLD_HOOKS)) {
      app.get(ACCOUNT_FOLD_HOOKS).register(notifyFoldHook);
      const box = app.get(OUTBOX);
      // A user who signs out of a device stops the push messages of that browser.
      held.push(
        box.on<SessionEndedEvent>(
          AUTH_SESSION_ENDED_EVENT,
          async (env) => {
            const { userId, reason, deviceId } = env.payload;
            if (typeof deviceId === 'string' && !KEEPS_DEVICE.has(reason)) await notify.subscriptions.dropDevice(userId, deviceId);
          },
          { name: 'notify.session-ended' },
        ),
      );
      if (cfg.alerts.newDevice.enabled) {
        notify.register(newDeviceNotification(cfg.alerts.newDevice.channels));
        held.push(box.on<DeviceNewEvent>(AUTH_DEVICE_NEW_EVENT, (env) => onDeviceNew(app, env), { name: 'notify.new-device' }));
      }
    }
    notify.checkChannels();
    if (cfg.digest.enabled) {
      held.push(schedule('notify.digest_hourly', cfg.digest.hourlyCron, hourlyDigestJob));
      held.push(schedule('notify.digest_daily', cfg.digest.dailyCron, dailyDigestJob));
    }
    if (cfg.receipts.enabled && notify.receiptChannels().length > 0) held.push(schedule('notify.push_receipts', cfg.receipts.cron, receiptsJob));
    if (cfg.retention.enabled) held.push(schedule('notify.retention', cfg.retention.cron, retentionJob));
  },
  shutdown(app) {
    for (const release of releases.get(app) ?? []) release();
    releases.delete(app);
  },
});

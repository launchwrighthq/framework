// The boot check of notify: every channel and every definition permission must resolve.
import { BootError, LaunchwrightError } from '@launchwrighthq/kernel';
import type { NotifyConfig } from '../config.mts';
import type { NotificationCatalog } from './catalog.mts';
import type { NotifyDeps } from './notify-deps.mts';

/**
 * Builds every configured channel and every channel that a definition names. Throws `BootError`
 * that names the key: an unknown channel, a missing driver key, an email channel without the
 * `mail` module, or a definition permission that no module registers.
 */
export function checkChannels(settings: NotifyConfig, catalog: NotificationCatalog, deps: NotifyDeps): void {
  const envFile = deps.envFile();
  const fail = (code: string, key: string, reason: string, cause?: unknown): never => {
    throw new BootError(code, `Boot failed in module "notify": key "${key}" ${reason}. Check ${envFile}.`, {
      ...(cause !== undefined ? { cause } : {}),
      context: { module: 'notify', key, envFile },
    });
  };
  const { channels } = deps;
  channels.checkDrivers();
  const used = new Set<string>(Object.keys(settings.drivers));
  for (const def of catalog.all()) {
    for (const channel of Object.keys(def.channels)) {
      used.add(channel);
      if (!channels.knows(channel)) fail('notify.channel.unknown', `notify.drivers.${channel}`, `names channel "${channel}" of notification "${def.type}", which no driver provides`);
      try {
        channels.driver(channel);
      } catch (err) {
        const key = err instanceof LaunchwrightError && typeof err.context.key === 'string' ? `.${err.context.key}` : '';
        fail('notify.channel.config', `notify.drivers.${channel}${key}`, `is missing or invalid for channel "${channel}" of notification "${def.type}"`, err);
      }
    }
    if (def.permission && !deps.permissions().has(def.permission)) {
      fail('notify.permission.unknown', `notify (${def.type})`, `names permission "${def.permission}", which no module registers`);
    }
    // Without the link, campaign and automatic mail has no List-Unsubscribe, and `mail` sends it as
    // transactional mail past an unsubscribe suppression.
    if ('email' in def.channels && catalog.hasUnsubscribe(def)) {
      const { secret, baseUrl } = settings.unsubscribe;
      const missing = secret === undefined ? 'secret' : baseUrl === undefined ? 'baseUrl' : undefined;
      if (missing !== undefined) fail('notify.unsubscribe.config', `notify.unsubscribe.${missing}`, `is required: notification "${def.type}" sends email with an unsubscribe link`);
    }
  }
  if (used.has('email') && !deps.hasMail()) fail('notify.channel.mail', 'notify.drivers.email', 'needs the mail module: add mailProvider to the app');
}

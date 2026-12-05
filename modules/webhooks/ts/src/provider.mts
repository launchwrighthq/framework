import { DB } from '@launchwrighthq/db';
import { safeFetch } from '@launchwrighthq/http';
import { type App, BootError, CLOCK, CONFIG, EVENTS, LOGGER, provider, systemClock } from '@launchwrighthq/kernel';
import { QUEUE, schedule } from '@launchwrighthq/queue';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { SEALED_BOX } from '@launchwrighthq/secrets';
import { type WebhooksConfig, webhooksConfig } from './config.mts';
import { PRUNE_JOB, pruneJob } from './jobs/prune.job.mts';
import { webhooksPermissions } from './permissions.mts';
import { type WebhookIo, WebhookService } from './services/webhooks.mts';
import { WEBHOOKS, WEBHOOKS_IO } from './tokens.mts';

/** The release of the `webhooks.prune` schedule of each app, called at the shutdown of that app. */
const releasePrune = new WeakMap<App, () => void>();

async function systemLookup(hostname: string): Promise<Array<{ address: string; family: number }>> {
  const dns = await import('node:dns');
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
}

/** The real world: `safeFetch`, the system DNS resolver, the system clock and `Math.random`. */
export const defaultWebhookIo: WebhookIo = {
  fetch: safeFetch,
  lookup: systemLookup,
  now: () => systemClock.now(),
  random: () => Math.random(),
};

/**
 * Registers the `webhooks.*` leaves and the `webhooks.deliver` job, and binds `WEBHOOKS` and
 * `WEBHOOKS_IO`. Boot fails when the sealed box has no key (`secrets.sealed.key`), because each
 * signing secret is stored sealed. The queue provider fails boot when its default driver lacks
 * the `delay` capability that `webhooks.deliver` needs. Boot schedules `webhooks.prune` on
 * `webhooks.pruneCron`.
 */
export const webhooksProvider = provider({
  name: 'webhooks',
  requires: ['kernel', 'db', 'queue', 'secrets', 'rbac'],
  config: { section: 'webhooks', schema: webhooksConfig },
  register(app) {
    app.get(PERMISSIONS).register(webhooksPermissions);
    const cfg = app.get(CONFIG).section<WebhooksConfig>('webhooks');
    app.singleton(WEBHOOKS_IO, (c) => ({ ...defaultWebhookIo, now: () => c.get(CLOCK).now() }));
    app.singleton(
      WEBHOOKS,
      (c) =>
        new WebhookService(
          {
            get db() {
              return c.get(DB);
            },
            get queue() {
              return c.get(QUEUE);
            },
            get box() {
              return c.get(SEALED_BOX);
            },
            get rbac() {
              return c.get(RBAC);
            },
            get io() {
              return c.get(WEBHOOKS_IO);
            },
            get log() {
              return c.has(LOGGER) ? c.get(LOGGER) : undefined;
            },
            get events() {
              return c.get(EVENTS);
            },
          },
          cfg,
        ),
    );
  },
  boot(app) {
    try {
      app.get(SEALED_BOX);
    } catch (cause) {
      const envFile = app.get(CONFIG).envFile;
      throw new BootError(
        'webhooks.sealed',
        `Boot failed in module "webhooks": key "secrets.sealed.key" is missing or invalid, and webhooks store each signing secret sealed. Check ${envFile}.`,
        { cause, context: { module: 'webhooks', key: 'secrets.sealed.key', envFile } },
      );
    }
    const cfg = app.get(CONFIG).section<WebhooksConfig>('webhooks');
    try {
      releasePrune.set(app, schedule(PRUNE_JOB, cfg.pruneCron, pruneJob));
    } catch (cause) {
      throw new BootError('webhooks.pruneCron', `Boot failed in module "webhooks": key "webhooks.pruneCron" is not a valid cron ("${cfg.pruneCron}").`, {
        cause,
        context: { module: 'webhooks', key: 'webhooks.pruneCron' },
      });
    }
  },
  shutdown(app) {
    releasePrune.get(app)?.();
    releasePrune.delete(app);
  },
});

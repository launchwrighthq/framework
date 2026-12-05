import { USER_DATA } from '@launchwrighthq/db';
import { type App, CONFIG, provider } from '@launchwrighthq/kernel';
import { type MailConfig, mailSection } from './config.mts';
import { MailManager } from './services/manager.mts';
import { requireQueue } from './services/peers.mts';
import { mailUserDataHook } from './services/user-data-hook.mts';
import { MAIL } from './tokens.mts';

const OUTBOX_SCHEDULE = 'mail.outbox';
/** The releases of the `mail.outbox` and `mail.outbox.purge` schedules of each app, called at the shutdown of that app. */
const releaseOutbox = new WeakMap<App, Array<() => void>>();

/**
 * Binds MAIL. Boot builds every configured transport, so a missing driver key fails
 * boot with the key named. `db` is optional at run time: without a DB binding, template
 * overrides and the suppression check are off, and `templates`, `suppressions` and `outbox`
 * throw. With `mail.outbox.enabled`, boot schedules job `mail.outbox` and the daily job
 * `mail.outbox.purge`; that needs the `queue` module (`mail.outbox.queue`). When `auth` binds
 * `USER_DATA`, boot registers the mail user data hook.
 */
export const mailProvider = provider({
  name: 'mail',
  requires: ['kernel'],
  config: { section: 'mail', schema: mailSection },
  register(app) {
    app.singleton(MAIL, (c) => new MailManager(c.get(CONFIG).section<MailConfig>('mail'), c));
  },
  async boot(app) {
    const mail = app.get(MAIL);
    mail.checkDrivers();
    // `auth` binds the user data hooks in its register(), so every boot() sees them.
    if (app.has(USER_DATA)) app.get(USER_DATA).register(mailUserDataHook);
    if (!mail.settings.outbox.enabled) return;
    const queue = await requireQueue('Config mail.outbox.enabled needs the queue module');
    const { outboxJob } = await import('./jobs/outbox.job.mts');
    const { OUTBOX_PURGE_CRON, OUTBOX_PURGE_SCHEDULE, outboxPurgeJob } = await import('./jobs/outbox-purge.job.mts');
    releaseOutbox.set(app, [
      queue.schedule(OUTBOX_SCHEDULE, mail.settings.outbox.cron, outboxJob),
      queue.schedule(OUTBOX_PURGE_SCHEDULE, OUTBOX_PURGE_CRON, outboxPurgeJob),
    ]);
  },
  shutdown(app) {
    for (const release of releaseOutbox.get(app) ?? []) release();
    releaseOutbox.delete(app);
  },
});

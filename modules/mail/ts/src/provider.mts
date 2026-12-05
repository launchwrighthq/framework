import { type App, CONFIG, provider } from '@launchwrighthq/kernel';
import { type MailConfig, mailSection } from './config.mts';
import { MailManager } from './services/manager.mts';
import { requireQueue } from './services/peers.mts';
import { MAIL } from './tokens.mts';

const OUTBOX_SCHEDULE = 'mail.outbox';
/** The release of the `mail.outbox` schedule of each app, called at the shutdown of that app. */
const releaseOutbox = new WeakMap<App, () => void>();

/**
 * Binds MAIL. Boot builds every configured transport, so a missing driver key fails
 * boot with the key named. `db` is optional at run time: without a DB binding, template
 * overrides and the suppression check are off, and `templates`, `suppressions` and `outbox`
 * throw. With `mail.outbox.enabled`, boot schedules job `mail.outbox`; that needs the `queue`
 * module (`mail.outbox.queue`).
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
    if (!mail.settings.outbox.enabled) return;
    const queue = await requireQueue('Config mail.outbox.enabled needs the queue module');
    const { outboxJob } = await import('./jobs/outbox.job.mts');
    releaseOutbox.set(app, queue.schedule(OUTBOX_SCHEDULE, mail.settings.outbox.cron, outboxJob));
  },
  shutdown(app) {
    releaseOutbox.get(app)?.();
    releaseOutbox.delete(app);
  },
});

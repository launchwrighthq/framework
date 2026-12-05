import { CACHE } from '@launchwrighthq/cache';
import { DB } from '@launchwrighthq/db';
import { RATE_POLICIES } from '@launchwrighthq/http';
import { type App, BootError, CLOCK, CONFIG, type Container, LOGGER, optionalPeer, provider } from '@launchwrighthq/kernel';
import { schedule } from '@launchwrighthq/queue';
import { type AbuseConfig, abuseConfig } from './config.mts';
import { retentionJob } from './jobs/retention.job.mts';
import { BotDetector } from './services/bots.mts';
import { CaptchaManager } from './services/captcha.mts';
import { DisposableDomains } from './services/disposable.mts';
import { RetentionService } from './services/retention.mts';
import { RiskService } from './services/risk.mts';
import { BOT_DETECTOR, CAPTCHA, DISPOSABLE, RETENTION, RISK } from './tokens.mts';

/** The name of the retention policy that prunes `audit_log` through `AUDIT.prune`. */
export const AUDIT_POLICY = 'audit.log';

/** The schedule of job `abuse.retention` per app, removed at the shutdown of that app. */
const unscheduleRetention = new WeakMap<App, () => void>();

const cfgOf = (c: Container): AbuseConfig => c.get(CONFIG).section<AbuseConfig>('abuse');

function bootFailure(app: App, key: string, reason: string, cause: unknown): BootError {
  const envFile = app.get(CONFIG).envFile;
  return new BootError('abuse.boot', `Boot failed in module "abuse": key "${key}" ${reason}. Check ${envFile}.`, {
    cause,
    context: { module: 'abuse', key, envFile },
  });
}

/**
 * When the `audit` module is installed and bound, registers the retention policy `audit.log` that
 * calls `AUDIT.prune`. `audit` is an optional peer, so a missing package is not an error.
 */
async function bindAuditPolicy(app: App, cfg: AbuseConfig): Promise<void> {
  if (!cfg.retention.audit.enabled) return;
  const audit = await optionalPeer('@launchwrighthq/audit', () => import('@launchwrighthq/audit'));
  if (audit === undefined || !app.has(audit.AUDIT)) return;
  const retention = app.get(RETENTION);
  if (retention.has(AUDIT_POLICY)) return;
  const log = app.get(audit.AUDIT);
  retention.policy({ name: AUDIT_POLICY, days: cfg.retention.audit.days, prune: (cutoff) => log.prune(cutoff) });
}

/**
 * Binds `RISK`, `DISPOSABLE`, `CAPTCHA`, `BOT_DETECTOR` and `RETENTION`. It needs the `db`, `cache`
 * and `queue` providers. Boot builds every captcha verifier of the config (a missing key fails boot
 * with the key named), checks the cache driver, schedules `abuse.retention`, and adds the audit
 * retention policy when `audit` is bound.
 */
export const abuseProvider = provider({
  name: 'abuse',
  requires: ['kernel', 'db', 'cache', 'queue'],
  config: { section: 'abuse', schema: abuseConfig },
  register(app) {
    app.singleton(DISPOSABLE, (c) => {
      const d = cfgOf(c).disposable;
      return new DisposableDomains({ file: d.file, extra: d.extra, allow: d.allow });
    });
    app.singleton(RISK, (c) => {
      const a = cfgOf(c);
      return new RiskService(
        { cache: c.get(CACHE).driver(a.cache), disposable: c.get(DISPOSABLE), policies: () => (c.has(RATE_POLICIES) ? c.get(RATE_POLICIES) : undefined), clock: c.get(CLOCK) },
        a.risk,
      );
    });
    app.singleton(CAPTCHA, (c) => new CaptchaManager(cfgOf(c).captcha, c));
    app.singleton(BOT_DETECTOR, (c) => new BotDetector(cfgOf(c).bot));
    app.singleton(RETENTION, (c) => {
      const r = cfgOf(c).retention;
      return new RetentionService({ db: c.get(DB), log: c.get(LOGGER), clock: c.get(CLOCK) }, { batch: r.batch, days: r.days });
    });
  },
  async boot(app) {
    const cfg = cfgOf(app);
    try {
      app.get(CACHE).driver(cfg.cache);
    } catch (cause) {
      throw bootFailure(app, 'abuse.cache', `names cache driver "${String(cfg.cache)}", which the cache module cannot build`, cause);
    }
    app.get(CAPTCHA).checkDrivers();
    app.get(RISK);
    app.get(BOT_DETECTOR);
    app.get(RETENTION);
    if (cfg.retention.enabled) {
      try {
        unscheduleRetention.set(app, schedule('abuse.retention', cfg.retention.cron, retentionJob));
      } catch (cause) {
        throw bootFailure(app, 'abuse.retention.cron', `is not a valid cron ("${cfg.retention.cron}")`, cause);
      }
    }
    await bindAuditPolicy(app, cfg);
  },
  shutdown(app) {
    unscheduleRetention.get(app)?.();
    unscheduleRetention.delete(app);
  },
});

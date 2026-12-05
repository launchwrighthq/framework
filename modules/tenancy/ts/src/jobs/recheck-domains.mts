// The recheck job of the custom domains. A scheduler (the `queue` module) runs it every few minutes.
import { CONFIG, LaunchwrightError, type Logger, z } from '@launchwrighthq/kernel';
import type { JobDef } from '@launchwrighthq/queue';
import type { TenancyConfig } from '../config.mts';
import type { CheckOutcome, DomainService } from '../services/domains.mts';
import { TENANT_DOMAINS } from '../tokens.mts';

/** The job name in the scheduler. */
export const RECHECK_DOMAINS_JOB = 'tenancy.domains.recheck';

export type RecheckSummary = Record<CheckOutcome, number> & { checked: number; errors: number };

export interface RecheckOptions {
  /** At most this many domains per run. */
  limit?: number;
  log?: Logger;
}

/**
 * Checks the due domains (`DomainService.due`) one after the other. A DNS lookup failure
 * (`tenancy.dns.lookup`) counts as an error, is logged, and leaves that domain as it was; the
 * run goes on with the next domain. Any other error stops the run.
 */
export async function recheckDomains(domains: Pick<DomainService, 'due' | 'check'>, opts: RecheckOptions = {}): Promise<RecheckSummary> {
  const summary: RecheckSummary = { checked: 0, errors: 0, verified: 0, pending: 0, failed: 0, taken: 0 };
  for (const d of await domains.due(opts.limit ?? 100)) {
    try {
      const { outcome } = await domains.check(d.id);
      summary.checked++;
      summary[outcome]++;
      if (outcome !== d.state) opts.log?.info('tenancy: custom domain state changed', { domainId: d.id, hostname: d.hostname, from: d.state, outcome });
    } catch (err) {
      if (!(err instanceof LaunchwrightError) || err.code !== 'tenancy.dns.lookup') throw err;
      summary.errors++;
      opts.log?.warn('tenancy: custom domain DNS lookup failed', { domainId: d.id, hostname: d.hostname, error: err.message });
    }
  }
  return summary;
}

/**
 * The queue job `tenancy.domains.recheck`. The `tenancy` provider schedules it on
 * `tenancy.domains.recheckCron` when the `queue` module is installed. One definition per process,
 * because the queue job registry refuses a second definition of one kind. Each run reads
 * TENANT_DOMAINS and `domains.recheckLimit` from the run's container scope and logs the summary.
 */
export const recheckDomainsJob: JobDef<void> = {
  kind: RECHECK_DOMAINS_JOB,
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const cfg = ctx.container.get(CONFIG).section<TenancyConfig>('tenancy');
    const summary = await recheckDomains(ctx.container.get(TENANT_DOMAINS), { limit: cfg.domains.recheckLimit, log: ctx.log });
    ctx.log.info('tenancy: custom domains rechecked', summary);
  },
};

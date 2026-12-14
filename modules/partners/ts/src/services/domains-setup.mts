// The domains part of `partnersProvider`: the config of the domains driver, the bindings of
// `PARTNER_DOMAINS` and `DOMAINS_DRIVER`, and the sync job, which runs every 5 minutes under its
// leader lock, so one replica walks the domains.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { safeFetch } from '@launchwrighthq/http';
import { type App, CLOCK, type Container, LOGGER, z } from '@launchwrighthq/kernel';
import { INTERVALS } from '@launchwrighthq/queue';
import { CloudflareDomainsDriver, cloudflareDomainsConfig } from '../drivers/domains/cloudflare.mts';
import type { DomainsDriver } from '../drivers/domains/contract.mts';
import { FakeDomainsDriver, fakeDomainsConfig } from '../drivers/domains/fake.mts';
import { DomainService } from './domains.mts';
import { DOMAINS_DRIVER, PARTNER_DOMAINS } from './domains-tokens.mts';
import { PARTNER_KIND } from './partners.mts';

/** The name of the sync task and of its leader lock. */
export const DOMAIN_SYNC_TASK = 'partners.domains.sync';
export const DOMAIN_SYNC_EVERY_MS = 5 * 60_000;

/**
 * Config `partners.domains`: the driver (`cloudflare` or `fake`) with its block, the interval of
 * the sync job and the hosts that no partner may claim. The partner console host is reserved too.
 */
export const domainsConfig = z
  .strictObject({
    driver: z.enum(['cloudflare', 'fake']).default('fake'),
    cloudflare: cloudflareDomainsConfig.optional(),
    fake: fakeDomainsConfig.optional(),
    syncEveryMs: z.number().int().min(60_000).default(DOMAIN_SYNC_EVERY_MS),
    reserved: z.array(z.string().min(1)).default([]),
  })
  .refine((c) => c.driver !== 'cloudflare' || c.cloudflare !== undefined, { message: 'The cloudflare driver needs the block partners.domains.cloudflare', path: ['cloudflare'] });
export type DomainsConfig = z.infer<typeof domainsConfig>;

/** The driver of config. */
export function domainsDriverOf(cfg: DomainsConfig): DomainsDriver {
  if (cfg.driver === 'cloudflare') return new CloudflareDomainsDriver(cfg.cloudflare ?? {}, { fetch: safeFetch });
  return new FakeDomainsDriver(cfg.fake ?? {});
}

/** Binds `DOMAINS_DRIVER` (unless a provider bound it) and `PARTNER_DOMAINS`. `host` is the partner console host. */
export function registerDomains(app: App, cfg: DomainsConfig, host?: string): void {
  if (!app.has(DOMAINS_DRIVER)) app.singleton(DOMAINS_DRIVER, () => domainsDriverOf(cfg));
  const reserved = [...cfg.reserved.map((h) => h.toLowerCase()), ...(host !== undefined ? [host.toLowerCase()] : [])];
  app.singleton(
    PARTNER_DOMAINS,
    (c: Container) =>
      new DomainService(c.get(DB), {
        driver: () => c.get(DOMAINS_DRIVER),
        audit: () => c.get(AUDIT),
        clock: c.get(CLOCK),
        stamp: (partnerId) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now()),
        reserved,
        ...(c.has(LOGGER) ? { log: c.get(LOGGER) } : {}),
      }),
  );
}

/** Adds the sync job to `INTERVALS`: each run walks every domain that is not live yet one step. */
export function bootDomains(app: App, cfg: DomainsConfig): void {
  app.get(INTERVALS).every(DOMAIN_SYNC_TASK, cfg.syncEveryMs, async () => {
    await app.get(PARTNER_DOMAINS).sync();
  });
}

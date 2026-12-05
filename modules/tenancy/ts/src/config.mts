import { z } from '@launchwrighthq/kernel';
import { TENANT_SLUG } from './services/names.mts';

/** The largest page of `TenantService.page`. */
export const TENANT_PAGE_MAX = 200;

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).default({});

const DAY_MS = 24 * 60 * 60 * 1000;

/** `brands: true` is short for `brands: { enabled: true }`. */
const brands = z.preprocess(
  (v) => (v === undefined ? { enabled: false } : typeof v === 'boolean' ? { enabled: v } : v),
  z.strictObject({
    enabled: z.boolean().default(true),
    /** The brand folders: `<dir>/<slug>/brand.json`. Relative to the working folder. */
    dir: z.string().min(1).default('assets/brand'),
  }),
);

/**
 * Config section `tenancy`.
 * - `resolve.order`: the resolvers in the order they run. The first one that names a tenant decides.
 * - `resolve.drivers.<name>`: the config of each resolver.
 * - `dns`: the DNS driver of the custom domain check (`doh` or `fake`).
 * - `domains`: the custom domain rules, and the cron and limit of the recheck job.
 * - `brands`: `true` or `{ enabled, dir }`. Boot reads and checks every `brand.json`.
 * - `seedDefault`: boot inserts the default tenant row when it is missing.
 * - `defaultTenant`: the slug and the name of that row.
 * - `cacheTtlMs`: how long a resolution stays in memory. 0 turns the cache off. In a deployment with
 *   more than one process, a suspension or a removed domain takes effect in other processes only after
 *   this time, so keep it short.
 */
export const tenancyConfig = z.strictObject({
  resolve: z
    .strictObject({
      order: z.array(z.string().min(1)).min(1).default(['single']),
      drivers: driverMap,
    })
    .default({ order: ['single'], drivers: {} }),
  dns: z
    .strictObject({
      default: z.string().min(1).default('doh'),
      drivers: driverMap,
    })
    .default({ default: 'doh', drivers: {} }),
  domains: z
    .strictObject({
      /** Hostnames that no tenant can add, with their subdomains. The `host` base domains are added. */
      reserved: z.array(z.string().min(1)).default([]),
      /** A verified domain is checked again after this time. */
      recheckEveryMs: z.number().int().positive().default(DAY_MS),
      /** A pending domain becomes failed when its record is still missing after this time. */
      pendingTtlMs: z.number().int().positive().default(7 * DAY_MS),
      /** At most this many domains per tenant. */
      maxPerTenant: z.number().int().positive().default(20),
      /** The cron (UTC) of the recheck job when the `queue` module is installed. `false` schedules nothing. */
      recheckCron: z.union([z.string().min(1), z.literal(false)]).default('*/5 * * * *'),
      /** At most this many domains per recheck run. */
      recheckLimit: z.number().int().positive().default(100),
    })
    .default({ reserved: [], recheckEveryMs: DAY_MS, pendingTtlMs: 7 * DAY_MS, maxPerTenant: 20, recheckCron: '*/5 * * * *', recheckLimit: 100 }),
  brands,
  seedDefault: z.boolean().default(true),
  defaultTenant: z
    .strictObject({
      slug: z.string().regex(TENANT_SLUG, 'is not a tenant slug').default('default'),
      name: z.string().min(1).default('Default'),
    })
    .default({ slug: 'default', name: 'Default' }),
  cacheTtlMs: z.number().int().nonnegative().default(5_000),
  /** The largest page of the tenant list. */
  pageMax: z.number().int().positive().default(TENANT_PAGE_MAX),
});
export type TenancyConfig = z.infer<typeof tenancyConfig>;

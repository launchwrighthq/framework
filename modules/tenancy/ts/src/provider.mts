import { DB, type DbConfig, metaOf, registeredTables } from '@launchwrighthq/db';
import type { Middleware } from '@launchwrighthq/http';
import { type App, BootError, CLOCK, CONFIG, EVENTS, LaunchwrightError, messageOf, optionalPeer, provider, type QueuePeer, type Token } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type TenancyConfig, tenancyConfig } from './config.mts';
import { RECHECK_DOMAINS_JOB, recheckDomainsJob } from './jobs/recheck-domains.mts';
import { tenancyPermissions } from './permissions.mts';
import type { TenantRow } from './schema.mts';
import { BrandLoader } from './services/brand.mts';
import { TtlCache } from './services/cache.mts';
import { DomainService } from './services/domains.mts';
import { bindTenants, releaseTenants } from './services/each.mts';
import { DnsManager, ResolverManager } from './services/managers.mts';
import { tenantMiddleware } from './services/middleware.mts';
import { TenantResolution } from './services/resolution.mts';
import { seedDefaultTenant, TenantService } from './services/tenants.mts';
import { BRANDS, TENANCY_DNS, TENANT_DOMAINS, TENANT_RESOLUTION, TENANT_RESOLVERS, TENANTS } from './tokens.mts';

/** The release of the recheck schedule of each app, so a shutdown drops only its own. */
const recheckReleases = new WeakMap<App, () => void>();

/** The base domains of the `host` resolver. No tenant can add them as a custom domain. */
function hostBases(cfg: TenancyConfig): string[] {
  const bases = cfg.resolve.drivers.host?.baseDomains;
  return Array.isArray(bases) ? bases.filter((b): b is string => typeof b === 'string') : [];
}

/** The members of `@launchwrighthq/queue` that tenancy reads. */
interface TenancyQueuePeer extends QueuePeer {
  readonly ACTIVE_TENANTS: Token<() => Promise<readonly string[]>>;
}

/** The `queue` module, when it is installed. `queue` is an optional peer, so a missing package gives undefined. */
const QUEUE_PEER = '@launchwrighthq/queue';
const loadQueue = () => optionalPeer<TenancyQueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));

/** The `http` module, when it is installed. `http` is an optional peer, so a missing package gives undefined. */
const loadHttp = () => optionalPeer('@launchwrighthq/http', () => import('@launchwrighthq/http'));

/**
 * Puts the tenant middleware first in `HTTP_MIDDLEWARE` when the `http` provider is in the app, so
 * every route runs in the tenant of its request and a module route that reads `TENANT_SCOPE`
 * finds it. The middleware that an earlier provider bound stays after it.
 */
async function mountMiddleware(app: App): Promise<void> {
  const http = await loadHttp();
  if (http === undefined || !app.has(http.LOCALE_RESOLVER)) return;
  const prior = app.has(http.HTTP_MIDDLEWARE) ? app.get(http.HTTP_MIDDLEWARE) : [];
  app.instance(http.HTTP_MIDDLEWARE, [tenantMiddleware() as unknown as Middleware, ...prior]);
}

/**
 * Refuses config `db.defaultTenant` in an app with tenant tables. With both, work that forgot its
 * tenant writes to the default tenant in place of an error.
 */
function refuseDefaultTenant(app: App): void {
  if (!app.get(CONFIG).section<DbConfig>('db').defaultTenant) return;
  const tables = registeredTables()
    .map(metaOf)
    .filter((t) => t.tenant === true)
    .map((t) => `${t.module}.${t.key}`);
  if (tables.length === 0) return;
  const envFile = app.config.envFile;
  const key = 'db.defaultTenant';
  throw new BootError(
    'tenancy.db.defaultTenant',
    `Boot failed in module "tenancy": key "${key}" is true, and the app has tenant tables (${tables.join(', ')}). Remove the key: tenancy gives each request its tenant. Work outside a request names its tenant with asTenantSlug, forEachTenant or lw --tenant. Check ${envFile}.`,
    { context: { module: 'tenancy', key, envFile, tables } },
  );
}

/** Gives `queue` the active tenants, for the schedules with `tenants: 'each'`. A binding of the project stays. */
async function bindActiveTenants(app: App): Promise<void> {
  const queue = await loadQueue();
  if (queue === undefined || !app.has(queue.QUEUE) || app.has(queue.ACTIVE_TENANTS)) return;
  app.instance(queue.ACTIVE_TENANTS, async () => (await app.get(TENANTS).active()).map((t) => t.id));
}

/**
 * Schedules `tenancy.domains.recheck` on `domains.recheckCron` when the `queue` provider is in the
 * app. A bad cron fails boot and names the key.
 */
async function scheduleRecheck(app: App, cfg: TenancyConfig): Promise<void> {
  if (cfg.domains.recheckCron === false) return;
  const queue = await loadQueue();
  if (queue === undefined || !app.has(queue.QUEUE)) return;
  try {
    recheckReleases.set(app, queue.schedule(RECHECK_DOMAINS_JOB, cfg.domains.recheckCron, recheckDomainsJob));
  } catch (cause) {
    const envFile = app.config.envFile;
    const key = 'tenancy.domains.recheckCron';
    throw new BootError('tenancy.recheck.cron', `Boot failed in module "tenancy": key "${key}" is not a valid cron. Check ${envFile}.`, {
      cause,
      context: { module: 'tenancy', key, envFile },
    });
  }
}

/**
 * Registers the `tenancy.*` leaves and binds the tenant services. Requires `db` and `rbac`.
 * `boot` refuses `db.defaultTenant` in an app with tenant tables. Then it builds every resolver and
 * DNS driver of the config, inserts the default tenant row when
 * `seedDefault` is true, reads every `brand.json` when `brands` is on, schedules the domain
 * recheck job and gives `queue` the active tenants when that module is installed, and mounts `tenantMiddleware` first in
 * `HTTP_MIDDLEWARE` when the `http` module is installed. Each failure is a BootError that names the key.
 */
export const tenancyProvider = provider({
  name: 'tenancy',
  requires: ['kernel', 'db', 'rbac'],
  config: { section: 'tenancy', schema: tenancyConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<TenancyConfig>('tenancy');
    app.get(PERMISSIONS).register(tenancyPermissions);
    const cache = new TtlCache<TenantRow | null>(cfg.cacheTtlMs);
    const clear = () => cache.clear();
    app.singleton(TENANCY_DNS, (c) => new DnsManager(cfg.dns, c));
    app.singleton(TENANT_RESOLVERS, (c) => new ResolverManager(cfg.resolve, c));
    app.singleton(TENANTS, (c) => new TenantService(c.get(DB), c.get(RBAC), clear, c.get(EVENTS), cfg.pageMax));
    app.singleton(
      TENANT_DOMAINS,
      (c) =>
        new DomainService(
          c.get(DB),
          c.get(RBAC),
          () => c.get(TENANCY_DNS).driver(),
          { ...cfg.domains, reserved: [...cfg.domains.reserved, ...hostBases(cfg)], now: () => c.get(CLOCK).date(), events: c.get(EVENTS) },
          clear,
        ),
    );
    app.singleton(TENANT_RESOLUTION, (c) => new TenantResolution(c.get(TENANT_RESOLVERS), c.get(TENANTS), c.get(TENANT_DOMAINS), cache));
    app.singleton(BRANDS, () => new BrandLoader(cfg.brands.dir));
  },
  async boot(app) {
    const cfg = app.get(CONFIG).section<TenancyConfig>('tenancy');
    const envFile = app.config.envFile;
    refuseDefaultTenant(app);
    app.get(TENANCY_DNS).checkDrivers();
    app.get(TENANT_RESOLVERS).checkDrivers();
    if (cfg.seedDefault) {
      try {
        await seedDefaultTenant(app.get(DB), cfg.defaultTenant);
      } catch (cause) {
        const reason = messageOf(cause);
        const key = cause instanceof LaunchwrightError && cause.code === 'tenancy.default.slug' ? 'tenancy.defaultTenant.slug' : 'tenancy.seedDefault';
        throw new BootError(
          'tenancy.seed',
          `Boot failed in module "tenancy": key "${key}": cannot insert the default tenant row (${reason}). Run \`lw db migrate\`, or set tenancy.seedDefault to false. Check ${envFile}.`,
          { cause, context: { module: 'tenancy', key, envFile } },
        );
      }
    }
    if (cfg.brands.enabled) {
      try {
        await app.get(BRANDS).loadAll();
      } catch (cause) {
        if (!(cause instanceof LaunchwrightError)) throw cause;
        const file = typeof cause.context.file === 'string' ? cause.context.file : undefined;
        throw new BootError(cause.code, `Boot failed in module "tenancy": key "tenancy.brands.dir": ${cause.message} Check ${envFile}.`, {
          cause,
          context: { ...cause.context, module: 'tenancy', key: 'tenancy.brands.dir', envFile, ...(file ? { file } : {}) },
        });
      }
    }
    bindTenants(app.get(TENANTS));
    await bindActiveTenants(app);
    await scheduleRecheck(app, cfg);
    await mountMiddleware(app);
  },
  shutdown(app) {
    releaseTenants(app.get(TENANTS));
    recheckReleases.get(app)?.();
    recheckReleases.delete(app);
  },
});

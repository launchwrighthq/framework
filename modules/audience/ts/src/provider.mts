import { ANALYTICS, SnapshotStore, STATS } from '@launchwrighthq/analytics';
import { USER_LIST_FILTERS } from '@launchwrighthq/auth';
import { CACHE } from '@launchwrighthq/cache';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, provider, z } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type AudienceConfig, audienceConfig } from './config.mts';
import { audiencePermissions } from './permissions.mts';
import { AcquisitionService } from './services/acquisitions.mts';
import { AnswerCache } from './services/answer-cache.mts';
import { AudienceService } from './services/audience.mts';
import { SEARCH_ENGINES, SOCIAL_NETWORKS, withExtraHosts } from './services/hosts.mts';
import { listenToAuth } from './services/listeners.mts';
import { modulesOn, queuePeer } from './services/peers.mts';
import { SeoService } from './services/seo.mts';
import { SearchConsoleManager } from './services/seo-drivers.mts';
import { SeoImport } from './services/seo-import.mts';
import { secretReader } from './services/seo-secrets.mts';
import { ACTIVE_EVENT, acquisitionsSource, activeDaysSource } from './services/stat-sources.mts';
import { SourceRuleRegistry } from './services/source-rules.mts';
import { audienceUserFilters } from './services/user-filters.mts';
import { ACQUISITIONS, AUDIENCE, AUDIENCE_MODULES, AUDIENCE_SOURCES, SEARCH_CONSOLES, SEO } from './tokens.mts';

/** The listeners and the schedule of each app, released at the shutdown of that app. */
const releases = new WeakMap<App, Array<() => void>>();

/**
 * Registers the leaf `audience.read` and binds `AUDIENCE_SOURCES` (unless an earlier provider
 * bound it), `ACQUISITIONS` and `AUDIENCE`. Boot binds
 * `AUDIENCE_MODULES` (which of `notify`, `payments` and `telegram` is on), registers the rollup
 * sources `audience-acquisitions` and `audience-active-days` on `STATS`, defines the analytics
 * event `auth.user.active`, adds the `reach` and `telegram` filters to `USER_LIST_FILTERS`,
 * listens to the auth events `auth.user_created`, `auth.visitor_attached` and `auth.user_active`,
 * and with `queue` schedules job `audience.snapshots` on `audience.snapshotsCron`. It binds
 * `SEARCH_CONSOLES` and `SEO`, builds the driver of each engine of `audience.searchConsole.sites`,
 * and with `queue` and a site schedules job `audience.search-console` on its `cron`.
 */
export const audienceProvider = provider({
  name: 'audience',
  requires: ['kernel', 'db', 'rbac', 'auth', 'analytics', 'cache'],
  config: { section: 'audience', schema: audienceConfig },
  register(app) {
    app.get(PERMISSIONS).register(audiencePermissions);
    const cfg = app.get(CONFIG).section<AudienceConfig>('audience');
    if (!app.has(AUDIENCE_SOURCES)) app.instance(AUDIENCE_SOURCES, new SourceRuleRegistry());
    const registered = app.get(AUDIENCE_SOURCES);
    app.singleton(
      ACQUISITIONS,
      (c) =>
        new AcquisitionService({
          db: c.get(DB),
          attachWindowMs: cfg.attachWindowMs,
          events: app.events,
          classify: {
            get rules() {
              return [...cfg.sources, ...registered.list()];
            },
            searchEngines: withExtraHosts(SEARCH_ENGINES, cfg.searchEngines),
            socialNetworks: withExtraHosts(SOCIAL_NETWORKS, cfg.socialNetworks),
            ownHosts: cfg.ownHosts,
            telegram: c.get(AUDIENCE_MODULES).telegram,
          },
        }),
    );
    app.singleton(AUDIENCE, (c) => {
      const clock = c.get(CLOCK);
      return new AudienceService({
        db: c.get(DB),
        stats: c.get(STATS),
        snapshots: new SnapshotStore(c.get(DB), clock),
        answers: new AnswerCache(c.get(CACHE).driver(cfg.cache), { ttlMs: cfg.cacheTtlMs, clock }),
        modules: c.get(AUDIENCE_MODULES),
        config: cfg,
        clock,
        acquisitions: c.get(ACQUISITIONS),
      });
    });
    app.singleton(SEARCH_CONSOLES, (c) => new SearchConsoleManager({ default: 'google', drivers: cfg.searchConsole.drivers }, c));
    app.singleton(SEO, (c) => {
      const clock = c.get(CLOCK);
      const importer = new SeoImport({ db: c.get(DB), consoles: c.get(SEARCH_CONSOLES), sites: cfg.searchConsole.sites, secret: secretReader(c), clock });
      return new SeoService({ db: c.get(DB), answers: c.get(AUDIENCE).deps.answers, config: cfg, clock, importer });
    });
  },
  async boot(app) {
    app.instance(AUDIENCE_MODULES, await modulesOn(app));
    const stats = app.get(STATS);
    for (const source of [acquisitionsSource, activeDaysSource]) if (!stats.sources().some((s) => s.key === source.key)) stats.register(source);
    app.get(ANALYTICS).defineTrackedEvent(ACTIVE_EVENT, z.object({}));
    const modules = app.get(AUDIENCE_MODULES);
    const filters = app.get(USER_LIST_FILTERS);
    for (const filter of audienceUserFilters(() => ({ notify: modules.notify(), telegram: modules.telegram }))) filters.register(filter);
    app.get(AUDIENCE);
    const queue = await queuePeer();
    const held: Array<() => void> = [];
    releases.set(app, held);
    held.push(listenToAuth(app, { db: app.get(DB), analytics: app.get(ANALYTICS), acquisitions: app.get(ACQUISITIONS) }, queue));
    const { snapshotsCron, searchConsole } = app.get(CONFIG).section<AudienceConfig>('audience');
    if (queue !== undefined && app.has(queue.QUEUE) && snapshotsCron !== null) {
      const { snapshotsJob } = await import('./jobs/snapshots.job.mts');
      held.push(queue.schedule('audience.snapshots', snapshotsCron, snapshotsJob));
    }
    for (const engine of new Set(searchConsole.sites.flatMap((s) => Object.keys(s.engines)))) app.get(SEARCH_CONSOLES).driver(engine);
    if (queue !== undefined && app.has(queue.QUEUE) && searchConsole.cron !== null && searchConsole.sites.length > 0) {
      const { searchConsoleJob } = await import('./jobs/search-console.job.mts');
      held.push(queue.schedule('audience.search-console', searchConsole.cron, searchConsoleJob));
    }
  },
  shutdown(app) {
    for (const release of releases.get(app) ?? []) release();
    releases.delete(app);
  },
});

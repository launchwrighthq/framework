import { DB } from '@launchwrighthq/db';
import { HTTP_ERROR_BODY, HTTP_GUARDS, HTTP_MIDDLEWARE, safeFetch } from '@launchwrighthq/http';
import { ACCOUNTS, type App, CLOCK, CONFIG, EVENTS, LOGGER, provider } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { type ApiConfig, apiConfig } from './config.mts';
import { API_PURGE_CRON, API_PURGE_SCHEDULE, apiPurgeJob } from './jobs/purge.job.mts';
import { isEndpoint } from './services/endpoint.mts';
import { apiErrorShaper, errorsMapped } from './services/errors.mts';
import { IdempotencyStore } from './services/idempotency.mts';
import { KeyFormat } from './services/key-service.mts';
import { ApiKeyService, apiKeyGuard } from './services/keys.mts';
import { OAuthService } from './services/oauth.mts';
import { queuePeer } from './services/peers.mts';
import { versionGate } from './services/versions.mts';
import { API_KEYS, IDEMPOTENCY, OAUTH } from './tokens.mts';

/** The schedule of job `api.purge` per app, removed at the shutdown of that app. */
const unschedulePurge = new WeakMap<App, () => void>();

/**
 * Validates config section `api`, binds `API_KEYS`, `IDEMPOTENCY` and `OAUTH`, adds the
 * `api-key` guard to `HTTP_GUARDS` and the version gate to `HTTP_MIDDLEWARE`. When
 * `ACCOUNTS` of the kernel is bound (the `auth` provider binds it), the keys and tokens of a
 * blocked or deleted user give 403 `api.key.suspended`. With `errorCodes` or `errorBody` set,
 * it binds `HTTP_ERROR_BODY` for the API routes, unless the app has one. With the `queue` module, boot
 * schedules job `api.purge` daily.
 */
export const apiProvider = provider({
  name: 'api',
  requires: ['kernel', 'db', 'http', 'rbac', 'audit'],
  config: { section: 'api', schema: apiConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<ApiConfig>('api');
    const accounts = () => (app.has(ACCOUNTS) ? app.get(ACCOUNTS) : undefined);
    const shared = { aliases: cfg.scopes.aliases, authorize: cfg.authorize, accounts };
    app.singleton(API_KEYS, (c) => new ApiKeyService(c.get(DB), c.get(RBAC), cfg.keys.touchSeconds, () => c.get(CLOCK).date(), { ...shared, format: new KeyFormat(cfg.keys), events: c.get(EVENTS) }));
    app.singleton(IDEMPOTENCY, (c) => new IdempotencyStore(c.get(DB), cfg.idempotency.ttlHours, () => c.get(CLOCK).date()));
    app.singleton(
      OAUTH,
      (c) => new OAuthService(c.get(DB), c.get(RBAC), cfg.oauth, () => c.get(CLOCK).date(), { ...shared, fetch: safeFetch, events: c.get(EVENTS), ...(c.has(LOGGER) ? { log: c.get(LOGGER) } : {}) }),
    );
    app.instance(HTTP_GUARDS, [...(app.has(HTTP_GUARDS) ? app.get(HTTP_GUARDS) : []), apiKeyGuard]);
    app.instance(HTTP_MIDDLEWARE, [...(app.has(HTTP_MIDDLEWARE) ? app.get(HTTP_MIDDLEWARE) : []), versionGate(() => cfg.versions)]);
    if (errorsMapped(cfg) && !app.has(HTTP_ERROR_BODY)) app.instance(HTTP_ERROR_BODY, apiErrorShaper(cfg, isEndpoint));
  },
  async boot(app) {
    const queue = await queuePeer();
    if (queue === undefined || !app.has(queue.QUEUE)) return;
    unschedulePurge.set(app, queue.schedule(API_PURGE_SCHEDULE, API_PURGE_CRON, apiPurgeJob));
  },
  shutdown(app) {
    unschedulePurge.get(app)?.();
    unschedulePurge.delete(app);
  },
});

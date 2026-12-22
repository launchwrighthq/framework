import { apiConfig, MCP_HOSTS, OAuthService } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { HTTP_GUARDS, safeFetch } from '@launchwrighthq/http';
import { ACCOUNTS, type App, CLOCK, CONFIG, type Container, EVENTS, LOGGER, provider } from '@launchwrighthq/kernel';
import { INTERVALS } from '@launchwrighthq/queue';
import type { PartnersConfig } from '../config.mts';
import type { AccessHook } from '../services/access-hooks.mts';
import { PartnerApiAccess } from '../services/api-access.mts';
import { PartnerApiKeyService } from '../services/api-keys.mts';
import { PartnerOAuthApps } from '../services/oauth-apps.mts';
import { PARTNER_KIND } from '../services/partners.mts';
import { PARTNER_ACCESS_HOOKS, PARTNERS } from '../tokens.mts';
import { buildPartnerApi } from './services/build.mts';
import { PartnerApiEntryRegistry } from './services/catalogue.mts';
import { ApiConfirmations } from './services/confirmations.mts';
import { partnerApiGuard } from './services/door.mts';
import { partnerMcpHost } from './services/mcp.mts';
import { PartnerPromptRegistry } from './services/prompts.mts';
import {
  PARTNER_API,
  PARTNER_API_ACCESS,
  PARTNER_API_CONFIRMATIONS,
  PARTNER_API_ENTRIES,
  PARTNER_API_KEYS,
  PARTNER_MCP_PROMPTS,
  PARTNER_OAUTH,
  PARTNER_OAUTH_APPS,
} from './tokens.mts';

/** The interval task that deletes the confirmations of the partner API a day after their end. */
export const CONFIRMATIONS_PRUNE_TASK = 'partners.api.confirmations.prune';
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * The OAuth rules of the partner issuer: codes live 60 s, access tokens 1 h, refresh tokens 30
 * days. Its prefixes differ from the operator issuer, so a token of one never opens the other.
 */
export const partnerOAuthConfig = (): ReturnType<typeof apiConfig.parse>['oauth'] =>
  apiConfig.parse({
    oauth: {
      codeTtlSeconds: 60,
      accessTtlSeconds: 3600,
      refreshTtlDays: 30,
      tokenPrefixes: { access: 'lwpo_at_', refresh: 'lwpo_rt_', code: 'lwpo_c_', client: 'lwpc_' },
      nativeRedirects: true,
      metadataDocuments: true,
      grants: { enabled: true },
      storedRequests: true,
    },
  }).oauth;

/** A person grants `partner.read` while a live person of an active partner, and `partner.write` with a write leaf. */
function grantRule(c: Container): ConstructorParameters<typeof OAuthService>[1] {
  return {
    async can(actor, leaf, _tenantId, opts = {}) {
      const found = await c.get(PARTNERS).ofUser(actor.tenantId, actor.userId, opts);
      if (found === null) return false;
      if (leaf === 'partner.read') return true;
      return leaf === 'partner.write' && (found.role === 'owner' || found.permissions.some((l) => l.endsWith('.write')));
    },
  };
}

/** Revokes the keys and the apps of the people who lose a partner. Off keeps the keys: the door refuses them while off. */
function accessHook(c: Container): AccessHook {
  return async (tx, loss) => {
    const partner = await c.get(PARTNERS).get(loss.tenantId, loss.partnerId, { tx });
    if (partner === null) return;
    if (loss.userId !== null || loss.reason === 'partner-removed') await c.get(PARTNER_API_KEYS).revokeOf(tx, partner, loss.userId, loss.actor);
    await c.get(PARTNER_OAUTH_APPS).revokeOf(tx, partner, loss.userId, loss.reason);
  };
}

function bindServices(app: App): void {
  const clock = (c: Container) => c.get(CLOCK);
  const accountsOf = (c: Container) => () => (c.has(ACCOUNTS) ? c.get(ACCOUNTS) : undefined);
  app.singleton(PARTNER_API_KEYS, (c) => new PartnerApiKeyService(c.get(DB), { audit: () => c.get(AUDIT), accounts: accountsOf(c), clock: clock(c) }));
  app.singleton(
    PARTNER_API_ACCESS,
    (c) => new PartnerApiAccess(c.get(DB), { audit: () => c.get(AUDIT), clock: clock(c), stamp: (id) => stampTwinScope(c.get(CACHE), PARTNER_KIND, id, clock(c).now()) }),
  );
  app.singleton(PARTNER_OAUTH, (c) => {
    return new OAuthService(c.get(DB), grantRule(c), partnerOAuthConfig(), () => clock(c).date(), {
      accounts: accountsOf(c),
      // A partner that is off keeps its grants: the door refuses them until it is on again.
      keeps: async (tenantId, userId) => (await c.get(PARTNERS).ofUser(tenantId, userId, { inactive: true })) !== null,
      fetch: safeFetch,
      events: c.get(EVENTS),
      ...(c.has(LOGGER) ? { log: c.get(LOGGER) } : {}),
    });
  });
  app.singleton(PARTNER_OAUTH_APPS, (c) => new PartnerOAuthApps(c.get(DB), () => c.get(PARTNER_OAUTH), () => c.get(AUDIT)));
  app.singleton(PARTNER_API_CONFIRMATIONS, (c) => new ApiConfirmations(c.get(DB), clock(c)));
  app.singleton(PARTNER_API, (c) => buildPartnerApi(c));
}

/**
 * The partner API: keys, the door, the catalogue routes, the proxy tools of the operator, the
 * partner OAuth issuer and the MCP server of the partner host. Add it after `partnersProvider`.
 * It binds the tokens of `./tokens.mts`, adds the guard of `partner-api` to `HTTP_GUARDS`, the
 * partner host to `MCP_HOSTS` when `partners.host` is set, and an access hook that revokes the keys
 * and the apps of a person who loses the partner.
 */
export const partnerApiProvider = provider({
  name: 'partners-api',
  requires: ['partners', 'api'],
  register(app) {
    bindServices(app);
    if (!app.has(PARTNER_API_ENTRIES)) app.instance(PARTNER_API_ENTRIES, new PartnerApiEntryRegistry());
    if (!app.has(PARTNER_MCP_PROMPTS)) app.instance(PARTNER_MCP_PROMPTS, new PartnerPromptRegistry());
    app.instance(HTTP_GUARDS, [...(app.has(HTTP_GUARDS) ? app.get(HTTP_GUARDS) : []), partnerApiGuard]);
    const host = app.get(CONFIG).section<PartnersConfig>('partners').host;
    if (host !== undefined) app.instance(MCP_HOSTS, [...(app.has(MCP_HOSTS) ? app.get(MCP_HOSTS) : []), partnerMcpHost(host)]);
    app.get(PARTNER_ACCESS_HOOKS).add(accessHook(app));
  },
  boot(app) {
    app.get(INTERVALS).every(CONFIRMATIONS_PRUNE_TASK, HOUR_MS, async () => {
      await app.get(PARTNER_API_CONFIRMATIONS).prune(new Date(app.get(CLOCK).now() - DAY_MS));
    });
  },
});

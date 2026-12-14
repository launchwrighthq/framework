import { AUDIT } from '@launchwrighthq/audit';
import { CONSOLE_KINDS as AUTH_KINDS, CONSOLE_LINKS, CONSOLE_SESSIONS } from '@launchwrighthq/auth';
import { CACHE } from '@launchwrighthq/cache';
import { CONSOLE_KINDS, stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, type Container, EVENTS, provider } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type PartnersConfig, partnersConfig } from './config.mts';
import { partnerKind } from './partner/services/kind.mts';
import { partnersPermissions } from './permissions.mts';
import { partnerResolver } from './services/access.mts';
import { AccessHookRegistry } from './services/access-hooks.mts';
import { AccountResolver } from './services/accounts.mts';
import { PartnerLeafRegistry } from './services/leaves.mts';
import { MemberService } from './services/members.mts';
import { PARTNER_KIND, PartnerService } from './services/partners.mts';
import { PARTNER_LINK_KINDS, PartnerSignIn } from './services/sign-in.mts';
import { PARTNER_ACCESS_HOOKS, PARTNER_ACCOUNTS, PARTNER_LEAVES, PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS } from './tokens.mts';

const cfgOf = (app: Container): PartnersConfig => app.get(CONFIG).section<PartnersConfig>('partners');

/** Marks a write to a partner, so the next twin read of it misses the cache. */
function stamper(c: Container): (partnerId: string) => Promise<void> {
  return (partnerId) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());
}

function bindServices(app: App, cfg: PartnersConfig): void {
  const shared = (c: Container) => ({
    audit: () => c.get(AUDIT),
    access: () => c.get(CONSOLE_SESSIONS),
    hooks: c.get(PARTNER_ACCESS_HOOKS),
    events: () => c.get(EVENTS),
    stamp: stamper(c),
    clock: c.get(CLOCK),
  });
  app.singleton(PARTNER_ACCOUNTS, (c) => new AccountResolver(c.get(DB)));
  app.singleton(PARTNERS, (c) => new PartnerService(c.get(DB), { ...shared(c), defaults: cfg.defaults.switches }));
  app.singleton(PARTNER_SIGN_IN, (c) => new PartnerSignIn({ db: c.get(DB), links: () => c.get(CONSOLE_LINKS), partners: c.get(PARTNERS), audit: () => c.get(AUDIT) }));
  app.singleton(
    PARTNER_MEMBERS,
    (c) =>
      new MemberService(c.get(DB), {
        ...shared(c),
        partners: c.get(PARTNERS),
        leaves: c.get(PARTNER_LEAVES),
        accounts: c.get(PARTNER_ACCOUNTS),
        invite: (partner, userId, mintedBy, opts) => c.get(PARTNER_SIGN_IN).invite(partner, userId, mintedBy, opts),
      }),
  );
}

/**
 * Registers the operator leaves `partners.*`, binds `PARTNER_LEAVES` and `PARTNER_ACCESS_HOOKS`
 * (unless an earlier provider bound one), `PARTNERS`, `PARTNER_MEMBERS`, `PARTNER_SIGN_IN` and
 * `PARTNER_ACCOUNTS`. It registers the console kind `partner` twice: in `auth`, with its cookie,
 * its host, its five link kinds, the principal resolver and the rate buckets; and in `console`,
 * with the prefixes of the twin routes, the leaves and the cache of the twin answers. The
 * `requires` list holds `referrals`, so an app without it fails at boot.
 */
export const partnersProvider = provider({
  name: 'partners',
  requires: ['kernel', 'db', 'rbac', 'audit', 'cache', 'auth', 'console', 'referrals'],
  config: { section: 'partners', schema: partnersConfig },
  register(app) {
    const cfg = cfgOf(app);
    app.get(PERMISSIONS).register(partnersPermissions);
    if (!app.has(PARTNER_LEAVES)) app.instance(PARTNER_LEAVES, new PartnerLeafRegistry());
    if (!app.has(PARTNER_ACCESS_HOOKS)) app.instance(PARTNER_ACCESS_HOOKS, new AccessHookRegistry());
    bindServices(app, cfg);
    const resolve = partnerResolver(() => ({ partners: app.get(PARTNERS), members: app.get(PARTNER_MEMBERS), leaves: app.get(PARTNER_LEAVES), rbac: app.get(RBAC) }));
    app.get(AUTH_KINDS).register({
      name: PARTNER_KIND,
      session: { cookie: cfg.session.cookie, idleMs: cfg.session.idleMs, absoluteMs: cfg.session.absoluteMs },
      ...(cfg.host !== undefined ? { host: cfg.host } : {}),
      links: PARTNER_LINK_KINDS,
      resolve,
      rates: cfg.rates,
    });
    app.get(CONSOLE_KINDS).register(partnerKind(app, cfg));
  },
});

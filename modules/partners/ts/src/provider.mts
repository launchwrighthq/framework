import { APPROVALS } from '@launchwrighthq/approvals';
import { AUDIT } from '@launchwrighthq/audit';
import { CONSOLE_KINDS as AUTH_KINDS, CONSOLE_LINKS, CONSOLE_SESSIONS } from '@launchwrighthq/auth';
import { CACHE } from '@launchwrighthq/cache';
import { CONSOLE_KINDS, stampTwinScope } from '@launchwrighthq/console';
import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry, USER_DATA } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, type Container, EVENTS, optionalPeer, provider, type Token } from '@launchwrighthq/kernel';
import { INTERVALS, OUTBOX } from '@launchwrighthq/queue';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type PartnersConfig, partnersConfig } from './config.mts';
import { partnerKind } from './partner/services/kind.mts';
import { campaignsPermissions, partnersPermissions } from './permissions.mts';
import { partnerResolver } from './services/access.mts';
import { AccessHookRegistry } from './services/access-hooks.mts';
import { partnersFoldHook } from './services/account-fold.mts';
import { AccountResolver } from './services/accounts.mts';
import { bootBots, registerBots } from './services/bots-setup.mts';
import { bootPartnerBroadcasts, registerPartnerBroadcasts } from './services/broadcasts-setup.mts';
import { bootBuilder, registerBuilder } from './services/builder-provider.mts';
import { CAMPAIGN_RATES, type CampaignRates } from './services/campaign-spend.mts';
import { CampaignService } from './services/campaigns.mts';
import { bootDomains, registerDomains } from './services/domains-setup.mts';
import { GOAL_SWEEP_EVERY_MS, GOAL_SWEEP_LOOKBACK_MS, GOAL_SWEEP_TASK } from './services/goals-evaluator.mts';
import { PartnerLeafRegistry } from './services/leaves.mts';
import type { PaymentTables, SettledReader } from './services/ledger-feed.mts';
import { cpaHook, paymentHandlers } from './services/ledger-job.mts';
import { bootIntegrations, registerIntegrations } from './services/integrations-provider.mts';
import { bootLandings, PARTNER_LANDINGS, registerLandings } from './services/landings-provider.mts';
import { PARTNER_TAGS } from './services/integrations-tokens.mts';
import { MemberService } from './services/members.mts';
import { PARTNER_REPAIR, PartnerRepair } from './services/merge-repair.mts';
import { PARTNER_KIND, PartnerService } from './services/partners.mts';
import { PARTNER_LEDGER, PARTNER_LEDGER_RATES, PARTNER_TERMS, registerMoney } from './services/payouts-setup.mts';
import { REALTIME_PRESENCE, registerRealtime } from './services/realtime-provider.mts';
import type { RealtimePresence } from './services/realtime.mts';
import { registerPartnerSource } from './services/registries-audience.mts';
import { bootGrowth, registerGrowth } from './services/registries-provider.mts';
import { FACT_HOOKS, GOAL_EVALUATOR } from './services/registries-tokens.mts';
import type { RequestQueue } from './services/requests.mts';
import { PARTNER_LINK_KINDS, PartnerSignIn } from './services/sign-in.mts';
import { partnersUserDataHook } from './services/user-data.mts';
import { PARTNER_ACCESS_HOOKS, PARTNER_ACCOUNTS, PARTNER_CAMPAIGNS, PARTNER_LEAVES, PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS } from './tokens.mts';

const cfgOf = (app: Container): PartnersConfig => app.get(CONFIG).section<PartnersConfig>('partners');
const releases = new WeakMap<App, Array<() => void>>();
const AUDIENCE_PEER = '@launchwrighthq/audience';
const PAYMENTS_PEER = '@launchwrighthq/payments';
const ANALYTICS_PEER = '@launchwrighthq/analytics';

/** The members of `@launchwrighthq/audience` that `partners` reads. */
interface AudiencePeer {
  readonly AUDIENCE_SOURCES: Token<Parameters<typeof registerPartnerSource>[0]>;
}

/** The members of `@launchwrighthq/payments` that `partners` reads: the dated rates, and the settled payments for the repair. */
interface PaymentsPeer extends PaymentTables {
  readonly FX: Token<CampaignRates>;
  readonly PAYMENTS: Token<SettledReader>;
}

/** The member of `@launchwrighthq/analytics` that `partners` reads: the presence of the Realtime page. */
interface AnalyticsPeer {
  readonly ANALYTICS: Token<{ readonly presence: RealtimePresence }>;
}

/** Binds `REALTIME_PRESENCE` to the presence of `analytics` when that module is installed and no provider bound one. */
async function bindPresence(app: App): Promise<void> {
  if (app.has(REALTIME_PRESENCE)) return;
  const analytics = await optionalPeer<AnalyticsPeer>(ANALYTICS_PEER, () => import(/* @vite-ignore */ ANALYTICS_PEER));
  if (analytics !== undefined && app.has(analytics.ANALYTICS)) app.instance(REALTIME_PRESENCE, app.get(analytics.ANALYTICS).presence);
}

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
  app.singleton(
    PARTNER_CAMPAIGNS,
    (c) =>
      new CampaignService(c.get(DB), {
        audit: () => c.get(AUDIT),
        rates: () => (c.has(CAMPAIGN_RATES) ? c.get(CAMPAIGN_RATES) : undefined),
        memo: () => c.get(CACHE),
        tags: () => c.get(PARTNER_TAGS),
        clock: c.get(CLOCK),
      }),
  );
}

/** Binds `CAMPAIGN_RATES` to `FX` of `payments` when that module is installed and no provider bound the rates. */
async function bindRates(app: App): Promise<void> {
  if (app.has(CAMPAIGN_RATES)) return;
  const payments = await optionalPeer<PaymentsPeer>(PAYMENTS_PEER, () => import(/* @vite-ignore */ PAYMENTS_PEER));
  if (payments !== undefined && app.has(payments.FX)) app.instance(CAMPAIGN_RATES, app.get(payments.FX));
}

/** Registers what `partners` does with its rows in a merge of accounts and in an erasure or an export of a user. */
function bootAccountHooks(app: App): void {
  if (app.has(ACCOUNT_FOLD_HOOKS)) (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(partnersFoldHook({ audit: () => app.get(AUDIT), stamp: stamper(app) }));
  if (app.has(USER_DATA)) app.get(USER_DATA).register(partnersUserDataHook(() => app.get(PARTNERS)));
}

/** Binds the repair of `lw partners repair`. It reads payments when the app runs `payments`. */
async function bindRepair(app: App): Promise<void> {
  const peer = await optionalPeer<PaymentsPeer>(PAYMENTS_PEER, () => import(/* @vite-ignore */ PAYMENTS_PEER));
  app.singleton(
    PARTNER_REPAIR,
    (c) =>
      new PartnerRepair(c.get(DB), {
        hooks: () => (c.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).list(),
        ledger: () => c.get(PARTNER_LEDGER),
        terms: () => c.get(PARTNER_TERMS),
        rates: () => c.getOr(PARTNER_LEDGER_RATES, undefined),
        payments: peer !== undefined && c.has(peer.PAYMENTS) ? { tables: peer, reader: () => c.get(peer.PAYMENTS) } : null,
        audit: () => c.get(AUDIT),
        clock: c.get(CLOCK),
        stamp: stamper(c),
      }),
  );
}

/** Adds the outbox listeners of the facts and the ledger, and the goal sweep. Gives the releases. */
function bootMoneyAndGrowth(app: App): Array<() => void> {
  const outbox = app.get(OUTBOX);
  const held = [bootGrowth(app, outbox)];
  for (const [event, handler] of Object.entries(paymentHandlers(() => app.get(PARTNER_LEDGER)))) {
    held.push(outbox.on(event, handler, { name: `partners.ledger.${event.split('.')[1] ?? event}` }));
  }
  app.get(INTERVALS).every(GOAL_SWEEP_TASK, GOAL_SWEEP_EVERY_MS, async () => {
    await app.get(GOAL_EVALUATOR).sweep(new Date(app.get(CLOCK).now() - GOAL_SWEEP_LOOKBACK_MS));
  });
  return held;
}

/**
 * Registers the operator leaves `partners.*` and `campaigns.read`, binds `PARTNER_LEAVES` and `PARTNER_ACCESS_HOOKS`
 * (unless an earlier provider bound one), `PARTNERS`, `PARTNER_MEMBERS`, `PARTNER_SIGN_IN` and
 * `PARTNER_ACCOUNTS`. It registers the console kind `partner` twice: in `auth`, with its cookie,
 * its host, its five link kinds, the principal resolver and the rate buckets; and in `console`,
 * with the prefixes of the twin routes, the leaves and the cache of the twin answers. The
 * `requires` list holds `referrals` and `approvals`, so an app without one fails at boot.
 *
 * The growth part binds the registries of links, facts, goals and funnels. The money part binds
 * terms, the ledger, payouts and the payout kind of `APPROVALS`, adds the ledger job to
 * `INTERVALS` and the CPA hook to `FACT_HOOKS`. The landings part binds the template and asset
 * source registries, the landings, placements and the page, and the `partners.landing` request
 * kind; the builder part binds the builder and its runs. With `partners.domains` set, the domains
 * part binds `PARTNER_DOMAINS` and boot adds its sync job. The integrations part binds integrations,
 * postbacks, deliveries, tags and the pixel drivers, and adds the delivery fact hook and the goal
 * guard. Boot adds the fact hooks, the outbox listeners of the facts and the ledger, the goal
 * sweep, the model of `llm`, the cuts of `renderer`, the files of `storage`, the ports of `webhooks` and `secrets`, the reconcile and retention tasks, and the Partner
 * source of `audience` when that module is installed. `PARTNER_CAMPAIGNS` converts spend through
 * `CAMPAIGN_RATES`, which boot binds to `FX` of `payments` when that module is installed.
 *
 * The bots part binds the partner bots, their leases, bot links and the reader attribution, and
 * adds the request kinds `partners.bot` and `partners.bot_update`; boot adds the listener that
 * suspends or ends the bots of a partner that goes off or is removed. The broadcasts part binds
 * the partner broadcasts and adds the kind `partners.broadcast`; boot binds the ports to
 * `broadcasts` and adds the partner scope when that module is installed.
 *
 * Boot adds the fold hook of `partners` to `ACCOUNT_FOLD_HOOKS` and its user data hook to
 * `USER_DATA` of `auth`, and binds `PARTNER_REPAIR`, which the command `lw partners repair` runs.
 */
export const partnersProvider = provider({
  name: 'partners',
  requires: ['kernel', 'db', 'queue', 'rbac', 'audit', 'cache', 'auth', 'console', 'referrals', 'approvals'],
  config: { section: 'partners', schema: partnersConfig },
  register(app) {
    const cfg = cfgOf(app);
    app.get(PERMISSIONS).register(partnersPermissions);
    app.get(PERMISSIONS).register(campaignsPermissions);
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
    registerGrowth(app);
    registerIntegrations(app, cfg.googleServiceAccount !== undefined ? { googleServiceAccount: cfg.googleServiceAccount } : {});
    registerMoney(app, { queue: () => app.get(APPROVALS) as RequestQueue, intervals: () => app.get(INTERVALS), config: cfg.money });
    registerBots(app, { queue: () => app.get(APPROVALS) as RequestQueue, config: cfg.bots });
    registerPartnerBroadcasts(app, { perDay: cfg.broadcasts.perDay });
    registerLandings(app);
    registerRealtime(app);
    registerBuilder(app, { landings: (c) => c.get(PARTNER_LANDINGS) });
    if (cfg.domains !== undefined) registerDomains(app, cfg.domains, cfg.host);
    app.get(FACT_HOOKS).register(cpaHook(() => app.get(PARTNER_LEDGER)));
  },
  async boot(app) {
    const held = [...bootMoneyAndGrowth(app), bootBots(app)];
    held.push(await bootIntegrations(app));
    await bootPartnerBroadcasts(app);
    await bootLandings(app);
    await bootBuilder(app);
    const domains = cfgOf(app).domains;
    if (domains !== undefined) bootDomains(app, domains);
    bootAccountHooks(app);
    await bindRates(app);
    await bindRepair(app);
    await bindPresence(app);
    const audience = await optionalPeer<AudiencePeer>(AUDIENCE_PEER, () => import(/* @vite-ignore */ AUDIENCE_PEER));
    if (audience !== undefined && app.has(audience.AUDIENCE_SOURCES)) registerPartnerSource(app.get(audience.AUDIENCE_SOURCES));
    releases.set(app, held);
  },
  shutdown(app) {
    for (const release of releases.get(app) ?? []) release();
    releases.delete(app);
  },
});

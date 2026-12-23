// The money part of `partners`: its config, its tokens and its registration. The provider calls
// `registerMoney` with the queue of `approvals` and the interval runner of `queue`, which it reads
// from the container.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, type Container, EVENTS, LOGGER, optionalPeer, type Token, token, z } from '@launchwrighthq/kernel';
import { factEventHook } from './facts.mts';
import { claimAttribution, LedgerService, type PartnerAttribution } from './ledger.mts';
import type { LedgerRates } from './ledger-base.mts';
import { paymentFeed, type PaymentTables, type SettledReader } from './ledger-feed.mts';
import { LEDGER_EVERY_MS, LEDGER_LOOKBACK_MS, LEDGER_TASK, type PaymentFeed, runLedger } from './ledger-job.mts';
import { PARTNER_KIND } from './partners.mts';
import { payoutKind, PayoutService } from './payouts.mts';
import { frameworkRails, type RailRegistry } from './rails.mts';
import { FACT_HOOKS } from './registries-tokens.mts';
import { RequestKindRegistry, type RequestQueue } from './requests.mts';
import { TermsService } from './terms.mts';

/**
 * Config of the money part, the key `money` of section `partners`.
 * - `minRequestMinor`: the smallest payout request when the terms of a partner name none.
 * - `usualWaitHours`: the usual wait for a decision, shown on the Settlements page.
 * - `ledgerEveryMs`: how often the ledger job runs; null runs no job.
 * - `ledgerLookbackMs`: how far back the ledger job reads payments.
 */
export const moneyConfig = z.strictObject({
  minRequestMinor: z.number().int().min(1).default(5_000),
  usualWaitHours: z.number().int().min(1).max(8_760).default(48),
  ledgerEveryMs: z.number().int().min(1_000).nullable().default(LEDGER_EVERY_MS),
  ledgerLookbackMs: z.number().int().min(60_000).default(LEDGER_LOOKBACK_MS),
});
export type MoneyConfig = z.infer<typeof moneyConfig>;

/** The payout rails. A product adds a rail in `register()`, after `partnersProvider`. */
export const PARTNER_RAILS = token<RailRegistry>('partners.rails');
/** The terms of each partner and their versions. */
export const PARTNER_TERMS = token<TermsService>('partners.terms');
/** The ledger writers. */
export const PARTNER_LEDGER = token<LedgerService>('partners.ledger');
/** The payouts and the payout requests. */
export const PARTNER_PAYOUTS = token<PayoutService>('partners.payouts');
/** The partner request kinds. */
export const PARTNER_REQUEST_KINDS = token<RequestKindRegistry>('partners.request-kinds');
/** The request queue: `APPROVALS` of `approvals`. */
export const PARTNER_REQUEST_QUEUE = token<RequestQueue>('partners.request-queue');
/** The partner of a user. Bind another one before `partnersProvider` for partner links that name another inviter. */
export const PARTNER_ATTRIBUTION = token<PartnerAttribution>('partners.attribution');
/** The payments that miss a line or a fact. With `payments` in the app, the default feed reads its tables; an app can bind another one before the boot. */
export const PARTNER_PAYMENT_FEED = token<PaymentFeed>('partners.payment-feed');
/** The dated rates that convert a payment to the currency of its partner: `FX` of `payments`, unless a provider binds another one. */
export const PARTNER_LEDGER_RATES = token<LedgerRates>('partners.ledger-rates');
/** The money config. */
export const PARTNER_MONEY_CONFIG = token<MoneyConfig>('partners.money-config');

/** The interval runner of `queue`: each run of a task takes the leader lock of its name. */
export interface Intervals {
  every(name: string, everyMs: number, work: () => Promise<void>): void;
}

export interface MoneyParts {
  queue: () => RequestQueue;
  intervals?: () => Intervals;
  config?: Partial<MoneyConfig>;
}

const PAYMENTS_PEER = '@launchwrighthq/payments';

/** The members of `@launchwrighthq/payments` that the ledger reads. */
interface PaymentsPeer extends PaymentTables {
  readonly PAYMENTS: Token<SettledReader>;
  readonly FX: Token<LedgerRates>;
}

/** Binds the payment feed and the rates to `payments` when the app runs it and no provider bound them. Logs once when no feed is bound. */
async function bindPayments(app: App): Promise<void> {
  if (!app.has(PARTNER_PAYMENT_FEED) || !app.has(PARTNER_LEDGER_RATES)) {
    const peer = await optionalPeer<PaymentsPeer>(PAYMENTS_PEER, () => import(/* @vite-ignore */ PAYMENTS_PEER));
    if (peer !== undefined && !app.has(PARTNER_LEDGER_RATES) && app.has(peer.FX)) app.singleton(PARTNER_LEDGER_RATES, (c) => c.get(peer.FX));
    if (peer !== undefined && !app.has(PARTNER_PAYMENT_FEED) && app.has(peer.PAYMENTS)) app.instance(PARTNER_PAYMENT_FEED, paymentFeed(peer, () => app.get(peer.PAYMENTS)));
  }
  if (!app.has(PARTNER_PAYMENT_FEED)) app.get(LOGGER).warn('partners.payments.no_feed', { effect: 'a lost payment event is not repaired', fix: 'enable the payments module or bind PARTNER_PAYMENT_FEED' });
}

const stamper = (c: Container) => (partnerId: string) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());

/** Binds the money services, registers the payout kind in the queue and adds the fact event hook and the ledger job. Call it in `register()`, after `registerGrowth`. */
export function registerMoney(app: App, parts: MoneyParts): void {
  const cfg = moneyConfig.parse(parts.config ?? {});
  app.instance(PARTNER_MONEY_CONFIG, cfg);
  if (!app.has(PARTNER_RAILS)) app.instance(PARTNER_RAILS, frameworkRails());
  if (!app.has(PARTNER_ATTRIBUTION)) app.instance(PARTNER_ATTRIBUTION, claimAttribution);
  app.singleton(PARTNER_REQUEST_QUEUE, () => parts.queue());
  app.singleton(PARTNER_TERMS, (c) => new TermsService(c.get(DB), { rails: c.get(PARTNER_RAILS), audit: () => c.get(AUDIT), clock: c.get(CLOCK), stamp: stamper(c) }));
  app.singleton(
    PARTNER_LEDGER,
    (c) =>
      new LedgerService(c.get(DB), {
        terms: c.get(PARTNER_TERMS),
        attribution: c.get(PARTNER_ATTRIBUTION),
        rates: () => c.getOr(PARTNER_LEDGER_RATES, undefined),
        recorded: async (tenantId, paymentId) => (c.has(PARTNER_PAYMENT_FEED) ? c.get(PARTNER_PAYMENT_FEED).payment(tenantId, paymentId) : null),
        events: () => c.get(EVENTS),
        log: c.get(LOGGER),
        stamp: stamper(c),
      }),
  );
  app.singleton(
    PARTNER_PAYOUTS,
    (c) =>
      new PayoutService(c.get(DB), {
        ledger: c.get(PARTNER_LEDGER),
        rails: c.get(PARTNER_RAILS),
        queue: () => c.get(PARTNER_REQUEST_QUEUE),
        audit: () => c.get(AUDIT),
        events: () => c.get(EVENTS),
        minRequestMinor: cfg.minRequestMinor,
        clock: c.get(CLOCK),
      }),
  );
  const kinds = new RequestKindRegistry();
  app.instance(PARTNER_REQUEST_KINDS, kinds);
  kinds.add(parts.queue(), payoutKind(() => app.get(PARTNER_PAYOUTS)), 'Payout');
  app.get(FACT_HOOKS).register(factEventHook(() => app.get(EVENTS)));
  // A boot rule runs after every register(), so a feed or a rate of a later provider stands first.
  app.bootRule('partners.payment-feed', bindPayments);
  if (cfg.ledgerEveryMs !== null && parts.intervals !== undefined) {
    const every = cfg.ledgerEveryMs;
    parts.intervals().every(LEDGER_TASK, every, async () => {
      await runLedger(app.get(DB), app.get(PARTNER_LEDGER), app.getOr(PARTNER_PAYMENT_FEED, null), { clock: app.get(CLOCK), lookbackMs: cfg.ledgerLookbackMs });
    });
  }
}

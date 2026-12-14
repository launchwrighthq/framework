// The money part of `partners`: its config, its tokens and its registration. The provider calls
// `registerMoney` with the queue of `approvals` and the interval runner of `queue`, which it reads
// from the container.
import { AUDIT } from '@launchwrighthq/audit';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, type Container, token, z } from '@launchwrighthq/kernel';
import { claimAttribution, LedgerService, type PartnerAttribution } from './ledger.mts';
import { LEDGER_EVERY_MS, LEDGER_LOOKBACK_MS, LEDGER_TASK, type PaymentFeed, runLedger } from './ledger-job.mts';
import { PARTNER_KIND } from './partners.mts';
import { payoutKind, PayoutService } from './payouts.mts';
import { frameworkRails, type RailRegistry } from './rails.mts';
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
/** The payments that the ledger job reads. The app binds it from the tables of `payments`; without it no job runs. */
export const PARTNER_PAYMENT_FEED = token<PaymentFeed>('partners.payment-feed');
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

const stamper = (c: Container) => (partnerId: string) => stampTwinScope(c.get(CACHE), PARTNER_KIND, partnerId, c.get(CLOCK).now());

/** Binds the money services, registers the payout kind in the queue and adds the ledger job. Call it in `register()`. */
export function registerMoney(app: App, parts: MoneyParts): void {
  const cfg = moneyConfig.parse(parts.config ?? {});
  app.instance(PARTNER_MONEY_CONFIG, cfg);
  if (!app.has(PARTNER_RAILS)) app.instance(PARTNER_RAILS, frameworkRails());
  if (!app.has(PARTNER_ATTRIBUTION)) app.instance(PARTNER_ATTRIBUTION, claimAttribution);
  app.singleton(PARTNER_REQUEST_QUEUE, () => parts.queue());
  app.singleton(PARTNER_TERMS, (c) => new TermsService(c.get(DB), { rails: c.get(PARTNER_RAILS), audit: () => c.get(AUDIT), clock: c.get(CLOCK), stamp: stamper(c) }));
  app.singleton(PARTNER_LEDGER, (c) => new LedgerService(c.get(DB), { terms: c.get(PARTNER_TERMS), attribution: c.get(PARTNER_ATTRIBUTION), stamp: stamper(c) }));
  app.singleton(
    PARTNER_PAYOUTS,
    (c) =>
      new PayoutService(c.get(DB), {
        ledger: c.get(PARTNER_LEDGER),
        rails: c.get(PARTNER_RAILS),
        queue: () => c.get(PARTNER_REQUEST_QUEUE),
        audit: () => c.get(AUDIT),
        minRequestMinor: cfg.minRequestMinor,
        clock: c.get(CLOCK),
      }),
  );
  const kinds = new RequestKindRegistry();
  app.instance(PARTNER_REQUEST_KINDS, kinds);
  kinds.add(parts.queue(), payoutKind(() => app.get(PARTNER_PAYOUTS)), 'Payout');
  if (cfg.ledgerEveryMs !== null && parts.intervals !== undefined) {
    const every = cfg.ledgerEveryMs;
    parts.intervals().every(LEDGER_TASK, every, async () => {
      if (!app.has(PARTNER_PAYMENT_FEED)) return;
      await runLedger(app.get(DB), app.get(PARTNER_LEDGER), app.get(PARTNER_PAYMENT_FEED), { clock: app.get(CLOCK), lookbackMs: cfg.ledgerLookbackMs });
    });
  }
}

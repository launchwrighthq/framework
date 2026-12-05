import { BaseDriver, systemClock, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson, secondary } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const redisCloudStatusConfig = z.strictObject({
  /** The account key, header `x-api-key`. */
  accountKey: z.string().min(1),
  /** The user secret key, header `x-api-secret-key`. Redis Cloud needs both. */
  secretKey: z.string().min(1),
  /** The days before a payment card expires at which the account needs a person. */
  cardExpiryWarningDays: z.number().positive().default(30),
  url: z.url().default('https://api.redislabs.com/v1'),
});

/** Subscription states that read ok. `error` and every other state read not ok. */
export const REDIS_CLOUD_HEALTHY = ['active', 'pending'] as const;

const subscriptionList = z.object({ subscriptions: z.array(z.object({ name: z.string().nullish(), status: z.string().nullish() })).nullish() });
const paymentMethods = z.object({
  paymentMethods: z
    .array(z.object({ creditCardEndsWith: z.union([z.number(), z.string()]).nullish(), expirationMonth: z.number().nullish(), expirationYear: z.number().nullish() }))
    .nullish(),
});

const DAY_MS = 86_400_000;

/** A card marked 02/2026 works through 28 February, so it stops at 00:00 UTC on 1 March. */
export function cardExpiresAt(month: number, year: number): number {
  return Date.UTC(year, month, 1);
}

/**
 * Redis Cloud: `GET /subscriptions` (Pro) proves both keys, `GET /fixed/subscriptions` adds the
 * Essentials ones, and `GET /payment-methods` gives the card expiry. A subscription in a state
 * other than `active` or `pending` reads not ok, and so does a card that expires within
 * `cardExpiryWarningDays`. A second request that fails keeps the reading and says why.
 */
export class RedisCloudStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof redisCloudStatusConfig>;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('redis-cloud', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = redisCloudStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.now = opts.now ?? (() => systemClock.date());
  }

  async probe(): Promise<StatusReading> {
    const headers = { 'x-api-key': this.cfg.accountKey, 'x-api-secret-key': this.cfg.secretKey };
    const subsOf = (body: unknown, what: string) =>
      (readBody(subscriptionList, body, 'status', 'redis-cloud', what).subscriptions ?? []).map((s) => ({ name: s.name ?? '?', status: (s.status ?? 'unknown').toLowerCase() }));
    const pro = await requestJson(this.fetchFn, 'status', 'redis-cloud', { url: `${this.cfg.url}/subscriptions`, headers });
    const subs = subsOf(pro.body, 'subscriptions');
    const fixed = await secondary('status', async () => subsOf((await requestJson(this.fetchFn, 'status', 'redis-cloud', { url: `${this.cfg.url}/fixed/subscriptions`, headers })).body, 'fixed subscriptions'));
    if (fixed.kind === 'ok') subs.push(...fixed.value);
    const odd = subs.find((s) => !(REDIS_CLOUD_HEALTHY as readonly string[]).includes(s.status));

    const cards = await secondary('status', async () => {
      const r = await requestJson(this.fetchFn, 'status', 'redis-cloud', { url: `${this.cfg.url}/payment-methods`, headers });
      return readBody(paymentMethods, r.body, 'status', 'redis-cloud', 'payment methods').paymentMethods ?? [];
    });
    let cardPart: string;
    let cardExpiring = false;
    if (cards.kind === 'ok') {
      const dated = cards.value.flatMap((c) => (c.expirationMonth != null && c.expirationYear != null ? [{ at: cardExpiresAt(c.expirationMonth, c.expirationYear), tail: String(c.creditCardEndsWith ?? '????') }] : []));
      const soonest = dated.sort((a, b) => a.at - b.at)[0];
      if (soonest === undefined) {
        cardPart = cards.value.length === 0 ? 'no payment method' : `${cards.value.length} payment methods with no expiry`;
      } else {
        const days = Math.floor((soonest.at - this.now().getTime()) / DAY_MS);
        cardExpiring = days <= this.cfg.cardExpiryWarningDays;
        cardPart = days < 0 ? `card ending ${soonest.tail} expired ${-days} days ago` : `card ending ${soonest.tail} expires in ${days} days`;
      }
    } else {
      cardPart = cards.kind === 'forbidden' ? 'payment methods not readable with this key' : `payment methods not read: ${cards.why}`;
    }
    const subsPart = subs.length === 0 ? 'no subscriptions' : odd ? `subscription ${odd.name} is ${odd.status}` : `${subs.length} subscriptions active`;
    const fixedPart = fixed.kind === 'failed' ? `; Essentials not read: ${fixed.why}` : '';
    return { ok: odd === undefined && !cardExpiring, detail: `${subsPart}, ${cardPart}${fixedPart}` };
  }
}

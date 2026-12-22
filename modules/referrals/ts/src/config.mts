import { BootError, z } from '@launchwrighthq/kernel';

/** The framework capture adapters, each on or off. A product adapter has no switch here. */
export const captureConfig = z.strictObject({
  web: z.boolean().default(true),
  telegram: z.boolean().default(true),
  bot: z.boolean().default(true),
  landing: z.boolean().default(true),
});

/**
 * The referral network. `depth` is the count of levels that earn, and `rates` holds one rate in
 * basis points per level, level 1 first. Boot refuses a `rates` list whose length differs from
 * `depth` (`referrals.network.rates`).
 */
export const networkConfig = z.strictObject({
  depth: z.number().int().min(1).default(1),
  rates: z.array(z.number().int().min(0).max(10_000)).min(1).default([1000]),
  /** True: a partner earns in the friend network like a user. */
  partnersEarn: z.boolean().default(false),
});

/**
 * The fraud signals of the framework.
 * - `freshAccount.idAbove`: a claim is held when the invitee's identity of `freshAccount.provider`
 *   has a numeric subject above this value. 0 turns the signal off.
 * - `linkedAccount`: a claim is held when the invitee shares an IP or a device key with the inviter.
 * - `linkedIpMaxAccounts`: an IP links two accounts only when at most this many accounts use it.
 *   With 1, an IP links nobody. A shared device key always links.
 */
export const signalsConfig = z.strictObject({
  freshAccount: z.strictObject({ provider: z.string().min(1).default('telegram'), idAbove: z.number().int().min(0).default(0) }).default({ provider: 'telegram', idAbove: 0 }),
  linkedAccount: z.boolean().default(true),
  linkedIpMaxAccounts: z.number().int().min(1).default(10),
});

/**
 * Rewards.
 * - `currency`: the currency of the framework reward kind `money` and of the `payment` source.
 * - `foldEveryMs`: the period of the fold task, which adds new rewards to the totals. Null: off.
 * - `recoverEveryMs`: the period of the recovery task, which writes the rewards and the reversals
 *   of lost payment events. It runs in an app with the `payments` module. Null: off.
 * - `recoverLookbackMs`: how far back the recovery task reads payments.
 */
export const rewardsConfig = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  foldEveryMs: z.number().int().min(100).nullable().default(2000),
  recoverEveryMs: z.number().int().min(1000).nullable().default(60_000),
  recoverLookbackMs: z.number().int().min(60_000).default(2 * 86_400_000),
});

/**
 * The addresses of the share URLs that `GET /v1/referrals/invite` builds.
 * - `path`: the path of the web link on the origin of the request.
 * - `bot`: the bot username, without `@`. Null: no Mini App and no bot link.
 * - `app`: the short name of the Mini App of `bot`. Null: the main Mini App of the bot.
 */
export const shareConfig = z.strictObject({
  path: z.string().startsWith('/').default('/'),
  bot: z.string().regex(/^[A-Za-z0-9_]{5,32}$/).nullable().default(null),
  app: z.string().regex(/^[A-Za-z0-9_]{3,30}$/).nullable().default(null),
});

/**
 * Config section `referrals`.
 * - `capture`: the framework capture adapters, each on or off.
 * - `claimWindow`: days after a claim, or after its release, in which its qualifier can confirm it (default 30).
 * - `qualifier`: the qualifier that confirms the claim of a user link (default `signed_in`).
 * - `sweepCron`: the cron of job `referrals.sweep` (default every minute). Null: not scheduled.
 * - `network`: depth, one rate per level, and `partnersEarn`.
 * - `link.prefix`: the start of every link token, before 10 base62 characters (default `r_`).
 * - `signals`: the framework fraud signals. `linkedAccount` also keeps a linked account from
 *   earning a reward of the account it is linked to.
 * - `rewards`: the currency of `money`, the fold period and the recovery of lost payment events.
 * - `share`: the web path, the bot and the Mini App of the share URLs.
 */
export const referralsConfig = z.strictObject({
  capture: captureConfig.default({ web: true, telegram: true, bot: true, landing: true }),
  claimWindow: z.number().int().min(1).default(30),
  qualifier: z.string().min(1).default('signed_in'),
  sweepCron: z.string().min(1).nullable().default('* * * * *'),
  network: networkConfig.default({ depth: 1, rates: [1000], partnersEarn: false }),
  link: z.strictObject({ prefix: z.string().regex(/^[a-z][a-z0-9]{0,6}_$/).refine((p) => p !== 'c_', 'c_ starts the click group of a start payload').default('r_') }).default({ prefix: 'r_' }),
  signals: signalsConfig.default({ freshAccount: { provider: 'telegram', idAbove: 0 }, linkedAccount: true, linkedIpMaxAccounts: 10 }),
  rewards: rewardsConfig.default({ currency: 'USD', foldEveryMs: 2000, recoverEveryMs: 60_000, recoverLookbackMs: 2 * 86_400_000 }),
  share: shareConfig.default({ path: '/', bot: null, app: null }),
});
export type ReferralsConfig = z.infer<typeof referralsConfig>;
export type NetworkConfig = z.infer<typeof networkConfig>;

/** Throws `referrals.network.rates` when `rates` does not hold exactly one rate per level of `depth`. */
export function assertNetwork(network: NetworkConfig): void {
  if (network.rates.length === network.depth) return;
  throw new BootError(
    'referrals.network.rates',
    `Boot failed in module "referrals": referrals.network.rates holds ${network.rates.length} rates for depth ${network.depth}. Give one rate in basis points per level.`,
    { context: { module: 'referrals', key: 'referrals.network.rates', depth: network.depth, rates: network.rates.length } },
  );
}

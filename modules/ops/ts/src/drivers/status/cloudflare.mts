import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const cloudflareStatusConfig = z.strictObject({
  /** An API token. It needs `Billing Read` for the subscription check. */
  token: z.string().min(1),
  /** The account whose subscriptions the probe reads. Without it the probe checks the token only. */
  accountId: z.string().min(1).optional(),
  url: z.url().default('https://api.cloudflare.com/client/v4'),
});

/** Subscription states that end in a stopped service. `AwaitingPayment` is the earliest. */
export const CLOUDFLARE_UNPAID = new Set(['AwaitingPayment', 'Cancelled', 'Failed', 'Expired']);

/** An account-owned token starts with this prefix. It has no user, so it verifies on the account. */
const ACCOUNT_TOKEN_PREFIX = 'cfat_';

const verify = z.object({ success: z.boolean(), result: z.object({ status: z.string() }).nullish() });
const subscriptions = z.object({
  success: z.boolean(),
  result: z.array(z.object({ state: z.string().nullish(), rate_plan: z.object({ id: z.string().nullish() }).nullish() })).nullish(),
});

/**
 * Cloudflare: verify the token, then read the account's subscriptions when `accountId` is set.
 * A token that is not `active`, or a subscription in CLOUDFLARE_UNPAID, reads not ok. A 403 on
 * the subscriptions means the token lacks `Billing Read`: the token works, so the reading stays
 * ok and the detail says what it could not check.
 */
export class CloudflareStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof cloudflareStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('cloudflare', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = cloudflareStatusConfig.parse(cfg);
    if (this.cfg.token.startsWith(ACCOUNT_TOKEN_PREFIX) && !this.cfg.accountId) {
      throw new LaunchwrightError('ops.status.config', 'cloudflare: an account token (cfat_) needs accountId', {
        context: { key: 'accountId' },
      });
    }
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const headers = { authorization: `Bearer ${this.cfg.token}` };
    const account = this.cfg.accountId ? `/accounts/${encodeURIComponent(this.cfg.accountId)}` : null;
    const verifyPath = this.cfg.token.startsWith(ACCOUNT_TOKEN_PREFIX) ? `${account}/tokens/verify` : '/user/tokens/verify';
    const v = await requestJson(this.fetchFn, 'status', 'cloudflare', { url: `${this.cfg.url}${verifyPath}`, headers });
    const tokenState = readBody(verify, v.body, 'status', 'cloudflare', 'token verify').result?.status;
    if (tokenState !== 'active') return { ok: false, detail: `the token is ${tokenState ?? 'not verified'}` };
    if (!account) return { ok: true, detail: 'token active; no accountId, so subscriptions are not checked' };

    const s = await requestJson(this.fetchFn, 'status', 'cloudflare', { url: `${this.cfg.url}${account}/subscriptions`, headers }, { allow: [403] });
    if (s.status === 403) return { ok: true, detail: 'token active; it lacks Billing Read, so subscriptions are not checked' };
    const subs = readBody(subscriptions, s.body, 'status', 'cloudflare', 'subscriptions').result ?? [];
    const unpaid = subs.filter((x) => x.state && CLOUDFLARE_UNPAID.has(x.state));
    if (unpaid.length > 0) {
      return { ok: false, detail: `unpaid subscriptions: ${unpaid.map((x) => `${x.rate_plan?.id ?? 'unknown plan'} ${x.state}`).join(', ')}` };
    }
    return { ok: true, detail: `token active, ${subs.length} subscriptions paid` };
  }
}

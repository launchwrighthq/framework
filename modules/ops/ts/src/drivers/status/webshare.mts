import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const webshareStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** The percent of the bandwidth allowance in use at which the account needs a person. */
  maxUsedPercent: z.number().positive().max(100).default(85),
  url: z.url().default('https://proxy.webshare.io/api/v2'),
});

const profile = z.object({ email: z.string() });
const subscription = z.object({ bandwidth_limit: z.number().nullish(), bandwidth_used: z.number().nullish() });

const GB = 1e9;
const gb = (bytes: number): number => Math.round((bytes / GB) * 100) / 100;

/**
 * Webshare: `GET /profile/` proves the key, then `GET /subscription/` gives the bandwidth
 * allowance. A 404 on the subscription means the account has none, which is not a fault.
 * The header is `Authorization: Token <key>`.
 */
export class WebshareStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof webshareStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('webshare', STATUS_SPEC_VERSION, ['auth', 'quota']);
    this.cfg = webshareStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const headers = { authorization: `Token ${this.cfg.apiKey}` };
    const p = await requestJson(this.fetchFn, 'status', 'webshare', { url: `${this.cfg.url}/profile/`, headers });
    readBody(profile, p.body, 'status', 'webshare', 'profile');
    const s = await requestJson(this.fetchFn, 'status', 'webshare', { url: `${this.cfg.url}/subscription/`, headers }, { allow: [404] });
    if (s.status === 404) return { ok: true, detail: 'key accepted; no subscription, so no allowance to check' };
    const sub = readBody(subscription, s.body, 'status', 'webshare', 'subscription');
    if (!sub.bandwidth_limit || sub.bandwidth_used == null) return { ok: true, detail: 'key accepted; the subscription has no bandwidth limit' };
    const quota = { used: gb(sub.bandwidth_used), limit: gb(sub.bandwidth_limit), unit: 'GB' };
    const percent = (sub.bandwidth_used / sub.bandwidth_limit) * 100;
    const ok = percent < this.cfg.maxUsedPercent;
    const head = `${quota.used} of ${quota.limit} GB bandwidth used (${percent.toFixed(1)}%)`;
    return { ok, quota, detail: ok ? head : `${head}, at or over the ${this.cfg.maxUsedPercent}% ceiling` };
  }
}

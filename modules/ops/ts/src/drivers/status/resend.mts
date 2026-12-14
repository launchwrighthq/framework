import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const resendStatusConfig = z.strictObject({
  /** A Resend API key with full access. A sending-only key cannot list domains. */
  apiKey: z.string().min(1),
  url: z.url().default('https://api.resend.com'),
});

/** The most domains one page holds. */
const PAGE = 100;

const domains = z.object({ has_more: z.boolean().nullish(), data: z.array(z.object({ name: z.string(), status: z.string() })) });
/** The Resend error body. An unknown or deleted key answers 400 `validation_error` outside the sending endpoints. */
const resendError = z.object({ name: z.string().nullish(), message: z.string().nullish() });

/**
 * Resend: `GET /domains`. Resend has no balance API. A domain that is not `verified` cannot send
 * mail, or lost its DNS records, so it reads not ok.
 */
export class ResendStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof resendStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('resend', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = resendStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const res = await requestJson(
      this.fetchFn,
      'status',
      'resend',
      { url: `${this.cfg.url}/domains?limit=${PAGE}`, headers: { authorization: `Bearer ${this.cfg.apiKey}` } },
      { allow: [400] },
    );
    if (res.status === 400) {
      const err = resendError.safeParse(res.body).data;
      const invalidKey = err?.name === 'validation_error' && /api key/i.test(err.message ?? '');
      const host = new URL(this.cfg.url).host;
      throw new LaunchwrightError(invalidKey ? 'ops.status.auth' : 'ops.status.http', `resend: ${host} ${invalidKey ? 'rejected the API key' : 'answered 400'} (HTTP 400)`, {
        context: { supplier: 'resend', host, status: 400 },
      });
    }
    const page = readBody(domains, res.body, 'status', 'resend', 'domains');
    const count = `${page.data.length}${page.has_more ? '+' : ''} domains`;
    const unverified = page.data.filter((d) => d.status !== 'verified').map((d) => `${d.name} (${d.status})`);
    if (unverified.length > 0) return { ok: false, detail: `${unverified.length} of ${count} not verified: ${unverified.join(', ')}` };
    return { ok: true, detail: `key accepted, ${count} verified` };
  }
}

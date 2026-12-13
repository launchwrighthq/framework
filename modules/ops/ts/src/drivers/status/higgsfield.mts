import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const higgsfieldStatusConfig = z.strictObject({
  /** The key id of a Higgsfield API credential. */
  keyId: z.string().min(1),
  /** The key secret of the same credential. */
  keySecret: z.string().min(1),
  /** The model path of the estimate. The estimate charges nothing. */
  estimatePath: z.string().regex(/^[a-z0-9._/-]+$/).default('higgsfield-ai/soul/v2/standard'),
  url: z.url().default('https://api.higgsfield.ai'),
});

const estimate = z.object({ usd: z.string() });

/**
 * Higgsfield: `POST /estimate/<model path>` with header `Authorization: Key <id>:<secret>`.
 * Higgsfield documents no balance read, so the probe proves the credential with a free estimate.
 * Higgsfield answers 403 when the balance is too low for a generation, which reads not ok.
 */
export class HiggsfieldStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof higgsfieldStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('higgsfield', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = higgsfieldStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const res = await requestJson(
      this.fetchFn,
      'status',
      'higgsfield',
      {
        method: 'POST',
        url: `${this.cfg.url}/estimate/${this.cfg.estimatePath}`,
        headers: { authorization: `Key ${this.cfg.keyId}:${this.cfg.keySecret}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'status probe' }),
      },
      { allow: [403] },
    );
    if (res.status === 403) return { ok: false, detail: 'credential accepted, the balance is too low for a generation (HTTP 403)' };
    const { usd } = readBody(estimate, res.body, 'status', 'higgsfield', 'estimate');
    return { ok: true, detail: `credential accepted, an estimate of ${this.cfg.estimatePath} reads ${usd} USD` };
  }
}

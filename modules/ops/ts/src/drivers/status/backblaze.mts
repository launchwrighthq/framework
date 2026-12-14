import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { basicAuth, type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const backblazeStatusConfig = z.strictObject({
  /** The application key id, or the account id for the master key. */
  keyId: z.string().min(1),
  /** The application key. */
  applicationKey: z.string().min(1),
  url: z.url().default('https://api.backblazeb2.com/b2api/v4'),
});

/** Only the fields the probe reads. The answer also holds an authorization token, which the probe never keeps. */
const authorized = z.object({
  apiInfo: z.object({
    storageApi: z.object({
      allowed: z.object({ capabilities: z.array(z.string()) }),
    }),
  }),
});
const refusal = z.object({ code: z.string() });

/**
 * Backblaze B2: `b2_authorize_account` with HTTP basic auth of `keyId:applicationKey`. B2 has no
 * balance API. A 403 whose `code` ends in `_cap_exceeded` means the account hit a cap that the
 * owner set, so B2 refuses calls until the cap rises: the key works and the reading is not ok.
 */
export class BackblazeStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof backblazeStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('backblaze', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = backblazeStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const headers = { authorization: basicAuth(this.cfg.keyId, this.cfg.applicationKey) };
    const res = await requestJson(this.fetchFn, 'status', 'backblaze', { url: `${this.cfg.url}/b2_authorize_account`, headers }, { allow: [403] });
    if (res.status === 403) {
      const code = refusal.safeParse(res.body).data?.code;
      if (code !== undefined && /^[a-z_]{1,64}_cap_exceeded$/.test(code)) return { ok: false, detail: `B2 refuses calls: ${code}` };
      const host = new URL(this.cfg.url).host;
      throw new LaunchwrightError('ops.status.auth', `backblaze: ${host} answered 403`, { context: { supplier: 'backblaze', host, status: 403 } });
    }
    const { capabilities } = readBody(authorized, res.body, 'status', 'backblaze', 'authorize account').apiInfo.storageApi.allowed;
    return { ok: true, detail: `key accepted with ${capabilities.length} capabilities` };
  }
}

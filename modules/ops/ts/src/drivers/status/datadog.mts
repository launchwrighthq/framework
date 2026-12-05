import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const datadogStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** The Datadog site, part of the host name. An EU key answers only on `datadoghq.eu`. */
  site: z.string().min(1).default('datadoghq.com'),
});

const validation = z.object({ valid: z.boolean() });

/**
 * Datadog: `GET /api/v1/validate` with header `DD-API-KEY`. Datadog has no balance, and its usage
 * API needs an application key, so the probe proves the API key only. The API answers 200 with
 * `valid: false` as well as 403, so both read `ops.status.auth`.
 */
export class DatadogStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof datadogStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('datadog', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = datadogStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const site = this.cfg.site.trim().replace(/^https?:\/\//, '');
    const { body } = await requestJson(this.fetchFn, 'status', 'datadog', { url: `https://api.${site}/api/v1/validate`, headers: { 'DD-API-KEY': this.cfg.apiKey } });
    if (!readBody(validation, body, 'status', 'datadog', 'validate').valid) {
      throw new LaunchwrightError('ops.status.auth', `datadog: api.${site} reports that the API key is not valid`, { context: { supplier: 'datadog', host: `api.${site}` } });
    }
    return { ok: true, detail: `API key valid on ${site}; Datadog has no balance API` };
  }
}

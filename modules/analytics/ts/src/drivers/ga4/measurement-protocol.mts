import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest, type ProviderResponse, readProviderBody } from '@launchwrighthq/kernel/fetch';
import { GA4_ENDPOINT } from '../../ga4/config.mts';
import { checkMpRequest, MP_COLLECT_PATH, MP_DEBUG_PATH, mpUrl } from '../../services/ga4-wire.mts';
import { type Ga4Driver, type Ga4DriverResult, type Ga4Endpoint, type Ga4HttpRequest, type Ga4Request, GA4_SPEC_VERSION, type Ga4ValidationMessage } from './contract.mts';

/**
 * Config of the `measurement-protocol` driver. The provider fills `endpoint` and `timeoutMs` from
 * `analytics.ga4`. `apiSecret` is the secret of the tag named `default`, the short form
 * `analytics.ga4.measurementId`: a project maps `GA4_API_SECRET` to it.
 */
export const measurementProtocolConfig = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).default(GA4_ENDPOINT),
  timeoutMs: z.number().int().positive().default(5_000),
  apiSecret: z.string().min(1).optional(),
});
export type MeasurementProtocolConfig = z.infer<typeof measurementProtocolConfig>;

const validationAnswer = z.object({
  validationMessages: z
    .array(z.object({ fieldPath: z.string().default(''), description: z.string().default(''), validationCode: z.string().default('') }))
    .default([]),
});

const AREA = 'analytics.ga4';

/**
 * GA4 Measurement Protocol: `POST <endpoint>/mp/collect?measurement_id=..&api_secret=..`, and
 * `/debug/mp/collect` for `validate`. Google answers 2xx with no body for any well-formed request,
 * so only the validation endpoint finds a bad field.
 */
export class MeasurementProtocolGa4Driver extends BaseDriver implements Ga4Driver {
  readonly config: MeasurementProtocolConfig;
  private readonly fetch: ProviderFetch<string>;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('measurement-protocol', GA4_SPEC_VERSION, ['validate']);
    this.config = measurementProtocolConfig.parse(cfg);
    this.fetch = (deps.fetch ?? globalThis.fetch) as ProviderFetch<string>;
  }

  prepare(req: Ga4Request, endpoint: Ga4Endpoint = 'collect'): Ga4HttpRequest {
    checkMpRequest(req.measurementId, req.apiSecret, req.body);
    const path = endpoint === 'debug' ? MP_DEBUG_PATH : MP_COLLECT_PATH;
    return { method: 'POST', url: mpUrl(this.config.endpoint, req.measurementId, req.apiSecret, path), headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body) };
  }

  async send(req: Ga4Request): Promise<Ga4DriverResult> {
    const http = this.prepare(req);
    try {
      const res = await this.post(http, 'send events', 'text');
      return { ok: true, retry: false, status: res.status };
    } catch (err) {
      if (!(err instanceof LaunchwrightError) || !err.code.startsWith(`${AREA}.`)) throw err;
      const status = typeof err.context.status === 'number' ? err.context.status : null;
      return { ok: false, retry: err.code === `${AREA}.unavailable`, status, error: err.message };
    }
  }

  async validate(req: Ga4Request): Promise<Ga4ValidationMessage[]> {
    const res = await this.post(this.prepare(req, 'debug'), 'validate events', 'json');
    return readProviderBody(validationAnswer, res.body ?? {}, { area: AREA, supplier: this.name, what: 'validation' }).validationMessages;
  }

  private post(http: Ga4HttpRequest, what: string, expect: 'json' | 'text'): Promise<ProviderResponse> {
    return providerRequest(this.fetch, {
      area: AREA,
      supplier: this.name,
      what,
      req: { method: http.method, url: http.url, headers: http.headers, body: http.body },
      expect,
      timeoutMs: this.config.timeoutMs,
    });
  }
}

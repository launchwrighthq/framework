import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkMpRequest, MP_COLLECT_PATH, MP_DEBUG_PATH, mpUrl } from '../../services/ga4-wire.mts';
import { statusOutcome } from '../../services/pixel-wire.mts';
import { type Ga4Driver, type Ga4DriverResult, type Ga4Endpoint, type Ga4HttpRequest, type Ga4Request, GA4_SPEC_VERSION, type Ga4ValidationMessage } from './contract.mts';

const FAKE_ENDPOINT = 'https://fake-ga4.invalid';

/** Config of the `fake` driver. `apiSecret` serves the tag named `default`, as in `measurement-protocol`. */
export const fakeGa4Config = z.strictObject({
  apiSecret: z.string().min(1).optional(),
  /** The HTTP status of every send, for tests of failures. 429 and 5xx give `retry`. */
  status: z.number().int().min(100).max(599).default(204),
  /** The answer of `validate`. */
  messages: z.array(z.strictObject({ fieldPath: z.string(), description: z.string(), validationCode: z.string() })).default([]),
});

/** One request that the fake took. */
export interface FakeGa4Sent {
  request: Ga4Request;
  endpoint: Ga4Endpoint;
}

/**
 * A ga4 driver for tests. It sends nothing. `sent` keeps every request of `send`, and `validated`
 * every request of `validate`, in order.
 */
export class FakeGa4Driver extends BaseDriver implements Ga4Driver {
  readonly sent: FakeGa4Sent[] = [];
  readonly validated: FakeGa4Sent[] = [];
  private readonly config: z.infer<typeof fakeGa4Config>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', GA4_SPEC_VERSION, ['validate']);
    this.config = fakeGa4Config.parse(cfg);
  }

  prepare(req: Ga4Request, endpoint: Ga4Endpoint = 'collect'): Ga4HttpRequest {
    checkMpRequest(req.measurementId, req.apiSecret, req.body);
    const path = endpoint === 'debug' ? MP_DEBUG_PATH : MP_COLLECT_PATH;
    return { method: 'POST', url: mpUrl(FAKE_ENDPOINT, req.measurementId, req.apiSecret, path), headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body) };
  }

  async send(req: Ga4Request): Promise<Ga4DriverResult> {
    this.prepare(req);
    this.sent.push({ request: req, endpoint: 'collect' });
    const status = this.config.status;
    const outcome = statusOutcome(status);
    return { ...outcome, status, ...(outcome.ok ? {} : { error: `fake: fake-ga4.invalid answered ${status}` }) };
  }

  async validate(req: Ga4Request): Promise<Ga4ValidationMessage[]> {
    this.prepare(req, 'debug');
    this.validated.push({ request: req, endpoint: 'debug' });
    return this.config.messages.map((m) => ({ ...m }));
  }
}

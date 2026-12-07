import type { Driver } from '@launchwrighthq/kernel';
import type { MpBody } from '../../services/ga4-wire.mts';

/** The version of the Ga4Driver interface. A breaking change bumps it. */
export const GA4_SPEC_VERSION = '1';

/** Optional abilities of a ga4 driver. `validate`: the driver asks the validation endpoint. */
export type Ga4Capability = 'validate';

/** One Measurement Protocol request for one stream. The service builds the body. */
export interface Ga4Request {
  measurementId: string;
  /** The Measurement Protocol secret of the stream. It never goes into a log line or an error. */
  apiSecret: string;
  body: MpBody;
}

/** The HTTP request that a driver sends. `prepare()` gives it without sending it. */
export interface Ga4HttpRequest {
  method: 'POST';
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * The outcome of one send. A driver never throws for an answer of Google.
 * - `retry`: a later send can succeed (no answer, 408, 429, 5xx).
 * - `error`: the status and a short reason, never the secret or the address query.
 */
export interface Ga4DriverResult {
  ok: boolean;
  retry: boolean;
  status: number | null;
  error?: string;
}

/** One message of the validation endpoint (`validationMessages[]` of its answer). */
export interface Ga4ValidationMessage {
  fieldPath: string;
  description: string;
  validationCode: string;
}

/** The kind of the `/debug/mp/collect` and `/mp/collect` path that `prepare` builds. */
export type Ga4Endpoint = 'collect' | 'debug';

/** The GA4 Measurement Protocol transport. */
export interface Ga4Driver extends Driver {
  /** The request for one body. Throws `analytics.ga4.invalid` for a body that GA4 cannot take. */
  prepare(req: Ga4Request, endpoint?: Ga4Endpoint): Ga4HttpRequest;
  /** Sends one request to the collect endpoint. Throws only for an invalid body, like `prepare`. */
  send(req: Ga4Request): Promise<Ga4DriverResult>;
  /**
   * Sends one request to the validation endpoint and gives its messages. An empty list means that
   * GA4 takes the request. Throws `analytics.ga4.unavailable` when the endpoint gives no answer.
   */
  validate(req: Ga4Request): Promise<Ga4ValidationMessage[]>;
}

import { LaunchwrightError } from '@launchwrighthq/kernel';
import { providerRequest, type ProviderResponse } from '@launchwrighthq/kernel/fetch';
import { type FaultScope, ProxyFault } from '../drivers/proxy/contract.mts';
import { observeError } from './probe.mts';
import { scrub } from './redact.mts';

/** The `fetch` that a driver uses for a provider API. Tests replace it with recorded answers. */
export type ApiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiCall {
  provider: string;
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
  /** The scope of a refused connection: PROVIDER for a single control daemon, else TRANSIENT. */
  refused?: FaultScope;
  /** Values to remove from error text, for example the API key. */
  secrets?: ReadonlyArray<string | undefined>;
}

/** The 4xx and 5xx statuses. `providerRequest` returns them, so the scope of each status stays here. */
const REFUSALS: readonly number[] = Array.from({ length: 200 }, (_, i) => 400 + i);

/** The scope of an API status: 401, 402, 403 are PROVIDER; 404 and 409 are SESSION; else TRANSIENT. */
export function apiStatusScope(status: number): FaultScope {
  if (status === 401 || status === 402 || status === 403) return 'PROVIDER';
  if (status === 404 || status === 409) return 'SESSION';
  return 'TRANSIENT';
}

/**
 * One JSON API call. Throws `ProxyFault` `proxy.<provider>.request` with the scope of the failure.
 * A redirect is not followed: a 3xx answer throws, so the auth header never reaches another host.
 */
export async function apiJson(fetch: ApiFetch, call: ApiCall): Promise<unknown> {
  const path = new URL(call.url).pathname;
  const where = `${call.method} ${path}`;
  const context = { provider: call.provider, method: call.method, path };
  let res: ProviderResponse;
  try {
    res = await providerRequest(fetch, {
      area: `proxy.${call.provider}`,
      supplier: call.provider,
      req: { method: call.method, url: call.url, ...(call.headers ? { headers: call.headers } : {}), ...(call.body !== undefined ? { json: call.body } : {}) },
      allow: REFUSALS,
      expect: 'text',
      timeoutMs: call.timeoutMs,
    });
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code === `proxy.${call.provider}.redirect`) {
      throw new ProxyFault(`proxy.${call.provider}.request`, `${call.provider} API ${where} returned ${String(cause.context.status)}`, 'TRANSIENT', {
        cause,
        context: { ...context, status: cause.context.status },
      });
    }
    const obs = observeError(cause);
    const scope: FaultScope = obs.kind === 'refused' ? (call.refused ?? 'TRANSIENT') : 'TRANSIENT';
    throw new ProxyFault(`proxy.${call.provider}.request`, `${call.provider} API ${where} failed: ${obs.kind}`, scope, { cause, context });
  }
  const text = res.body as string;
  if (res.status >= 300) {
    throw new ProxyFault(`proxy.${call.provider}.request`, `${call.provider} API ${where} returned ${res.status}`, apiStatusScope(res.status), {
      context: { ...context, status: res.status, body: scrub(text.slice(0, 200), call.secrets) },
    });
  }
  try {
    return text === '' ? null : (JSON.parse(text) as unknown);
  } catch (cause) {
    throw new ProxyFault(`proxy.${call.provider}.invalid`, `${call.provider} API ${where} returned no JSON`, 'TRANSIENT', { cause, context });
  }
}

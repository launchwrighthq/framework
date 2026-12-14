// The HTTP read of the fx drivers: one GET through `requestJson`, with each failure as
// `payments.fx.fetch` that names the driver and the call.
import { fetchError } from '../drivers/fx/contract.mts';
import { type FetchFn, requestJson } from './provider-http.mts';

export interface FxGet {
  /** The fx driver name, for example `frankfurter`. */
  driver: string;
  operation: string;
  url: string;
  timeoutMs: number;
  headers?: Record<string, string>;
}

/** The JSON answer of one GET. Rejects with `payments.fx.fetch`, the provider error as the cause. */
export async function fxGet(fetchFn: FetchFn, req: FxGet): Promise<unknown> {
  try {
    return await requestJson<unknown>(fetchFn, {
      driver: `fx.${req.driver}`,
      operation: req.operation,
      method: 'GET',
      url: req.url,
      timeoutMs: req.timeoutMs,
      ...(req.headers ? { headers: req.headers } : {}),
    });
  } catch (cause) {
    throw fetchError(req.driver, req.operation, cause);
  }
}

/**
 * Runs `read` for each code, one at a time, so a keyless API sees one call at once. A code whose
 * call fails is left out, and `FxService` asks the next source for it. Rejects with the first
 * error only when every call fails.
 */
export async function eachCode<T>(codes: readonly string[], read: (code: string) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  let first: unknown;
  let failed = 0;
  for (const code of codes) {
    try {
      out.push(...(await read(code)));
    } catch (error) {
      first ??= error;
      failed += 1;
    }
  }
  if (codes.length > 0 && failed === codes.length) throw first;
  return out;
}

/** The codes of `currencies` that `priced` holds, each once, in the asked order. */
export function pricedOf(priced: ReadonlySet<string>, currencies: readonly string[]): string[] {
  return [...new Set(currencies.filter((c) => priced.has(c)))];
}

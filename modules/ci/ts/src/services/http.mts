// One JSON request of a registry driver, with the errors mapped to `ci.registry.*`.
import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { providerRequest, statusSuffix } from '@launchwrighthq/kernel/fetch';

/** The part of `fetch` that the registry drivers use. Tests pass a fetch that replays recorded HTTP. */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; redirect?: 'manual'; signal?: AbortSignal },
) => Promise<Response>;

export const globalFetch: FetchLike = (url, init) => fetch(url, init);

/** The suffixes that `ci.registry` keeps from the kernel `statusSuffix`. Every other status is `http`. */
const KEPT: ReadonlySet<string> = new Set(['auth', 'not-found', 'unavailable']);

function classify(status: number): string {
  const suffix = statusSuffix(status);
  return KEPT.has(suffix) ? suffix : 'http';
}

/**
 * Sends one request through the kernel `providerRequest` and returns the parsed JSON body, or null
 * for an empty body. A redirect is never followed.
 * - `ci.registry.auth`: 401 or 403;
 * - `ci.registry.not-found`: 404;
 * - `ci.registry.unavailable`: no answer, 408, 425, 429 or 5xx;
 * - `ci.registry.http`: any other status outside 2xx, a redirect included;
 * - `ci.registry.read`: a body that is not JSON.
 * A message names the driver, the host, the status and what was asked. It never holds a header.
 */
export async function requestJson(fetchFn: FetchLike, driver: string, req: { method?: string; url: string; headers: Record<string, string>; body?: string }, what: string): Promise<unknown> {
  const res = await providerRequest(fetchFn, { area: 'ci.registry', supplier: driver, req, what, classify });
  return res.body;
}

/** Parses a body with a schema. A mismatch throws `ci.registry.read` that names the first field, never a value. */
export function readBody<T>(schema: z.ZodType<T>, body: unknown, driver: string, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join('.') || '(root)';
    throw new LaunchwrightError('ci.registry.read', `${driver}: unreadable ${what} body (at ${field})`, { cause: parsed.error, context: { driver, field } });
  }
  return parsed.data;
}

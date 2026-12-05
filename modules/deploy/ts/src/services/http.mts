import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { providerRequest } from '@launchwrighthq/kernel/fetch';

/** The part of `fetch` that the drivers use. Tests pass a fetch that replays recorded fixtures. */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; redirect?: 'manual'; signal?: AbortSignal },
) => Promise<Response>;

/** Options that a provider driver takes besides its config. */
export interface HttpOptions {
  fetch?: FetchLike;
}

/** The default fetch: the global one. */
export const globalFetch: FetchLike = (url, init) => fetch(url, init);

export interface JsonRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

/** The error area: `deploy.server.*` for a server provider, `deploy.target.*` for a target. */
export type Area = 'server' | 'target';

/**
 * Sends one request through the kernel `providerRequest` and returns the status and the parsed
 * JSON body (null for an empty body). A redirect is never followed.
 *
 * Errors are LaunchwrightError `deploy.<area>.<suffix>` with the kernel `statusSuffix`: `auth`
 * (401, 403), `not-found` (404), `unavailable` (no answer, 408, 425, 429, 5xx), `refused` (409,
 * 422, with the provider's own text in `context.detail`), `redirect` (3xx), `http` (any other
 * status) and `read` (a body that is not JSON). A message never holds the URL, a header or a body.
 */
export async function requestJson(
  fetchFn: FetchLike,
  area: Area,
  provider: string,
  req: JsonRequest,
  what: string,
): Promise<{ status: number; body: unknown }> {
  const res = await providerRequest(fetchFn, { area: `deploy.${area}`, supplier: provider, req, what });
  return { status: res.status, body: res.body };
}

/**
 * Parses a provider body with a zod schema. A body that does not match throws `deploy.<area>.read`
 * that names the provider and the first field. The message holds no value from the body.
 */
export function readBody<T>(schema: z.ZodType<T>, body: unknown, area: Area, provider: string, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String).join('.') || '(root)';
    throw new LaunchwrightError(`deploy.${area}.read`, `${provider}: unreadable ${what} body (at ${path})`, {
      cause: parsed.error,
      context: { provider, field: path },
    });
  }
  return parsed.data;
}

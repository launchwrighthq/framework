// One request of an edge provider API (Cloudflare, Bunny, Fastly). No request follows a redirect.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { isRedirect, providerRequest } from '@launchwrighthq/kernel/fetch';

/** The statuses from 400 to 599. The edge clients read the error body of the provider themselves. */
const ERROR_STATUSES: readonly number[] = Array.from({ length: 200 }, (_, i) => 400 + i);

export interface EdgeRequest {
  /** `cloudflare`, `bunny` or `fastly`: the error codes are `edge.<supplier>.request` and `.redirect`. */
  supplier: string;
  /** The provider name of a message, for example `Cloudflare` or `Bunny storage`. */
  label: string;
  method: string;
  url: string;
  /** The path of a message. A message never holds the host, a query value, a header or the body. */
  path: string;
  headers: Record<string, string>;
  body?: RequestInit['body'];
}

function noResponse(r: EdgeRequest, cause: unknown): LaunchwrightError {
  return new LaunchwrightError(`edge.${r.supplier}.request`, `${r.label} ${r.method} ${r.path} failed: no response`, { cause, context: { method: r.method, path: r.path } });
}

/**
 * Sends one request and returns the response with its status. A text body or no body goes through
 * the kernel `providerRequest`. A binary or multipart body goes straight to `fetchFn` with
 * `redirect: 'manual'`, because `providerRequest` sends text only. Every 3xx throws
 * `edge.<supplier>.redirect`, so a key in a header never reaches another host. No answer throws
 * `edge.<supplier>.request`. Any other status returns, so the caller reads the provider's error.
 */
export async function edgeRequest(fetchFn: typeof fetch, r: EdgeRequest): Promise<Response> {
  if (r.body === undefined || typeof r.body === 'string') {
    try {
      const res = await providerRequest(fetchFn, {
        area: `edge.${r.supplier}`,
        supplier: r.label,
        req: { method: r.method, url: r.url, headers: r.headers, ...(r.body !== undefined ? { body: r.body } : {}) },
        what: `${r.method} ${r.path}`,
        expect: 'text',
        accept: r.headers.accept ?? '*/*',
        allow: ERROR_STATUSES,
      });
      const text = res.body as string;
      return new Response(text === '' ? null : text, { status: res.status, headers: res.headers });
    } catch (cause) {
      if (cause instanceof LaunchwrightError && cause.code === `edge.${r.supplier}.unavailable`) throw noResponse(r, cause);
      throw cause;
    }
  }
  let res: Response;
  try {
    res = await fetchFn(r.url, { method: r.method, headers: r.headers, body: r.body, redirect: 'manual' });
  } catch (cause) {
    throw noResponse(r, cause);
  }
  if (isRedirect(res)) {
    await res.body?.cancel();
    throw new LaunchwrightError(`edge.${r.supplier}.redirect`, `${r.label} ${r.method} ${r.path} answered a redirect ${res.status}, which is not followed`, {
      context: { method: r.method, path: r.path, status: res.status },
    });
  }
  return res;
}

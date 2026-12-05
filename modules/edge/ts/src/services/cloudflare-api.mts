// A small client over the Cloudflare API v4 (https://developers.cloudflare.com/api/). Every
// response is the envelope `{ success, errors, result }`. An error never carries the token.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Capability } from './capabilities.mts';
import { missingKey } from './driver.mts';
import { edgeRequest } from './provider-fetch.mts';

export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';

/** The keys that every Cloudflare driver shares (`edge.providers.cloudflare`). */
export const cloudflareConfig = z.looseObject({
  /** An API token with the permissions of the capabilities in use. */
  apiToken: z.string().min(1),
  /** The account of Workers, KV, R2, Stream, Images and load balancer pools. */
  accountId: z.string().min(1).optional(),
  /** The zone of DNS, purge, routes, custom hostnames, WAF and zone settings. */
  zoneId: z.string().min(1).optional(),
  apiBase: z.url().default(CLOUDFLARE_API),
});
export type CloudflareConfig = z.infer<typeof cloudflareConfig>;

/** The base64 text of bytes, in chunks so a large file does not overflow the call stack. */
export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * The asset key of a file for Pages and Workers static assets: 32 hex characters of a hash over
 * the base64 content and the extension. Wrangler hashes the same input with BLAKE3. The API reads
 * the key as an opaque name, so the drivers use SHA-256 of WebCrypto.
 */
export async function assetKey(b64: string, path: string): Promise<string> {
  const ext = /\.([^./]+)$/.exec(path)?.[1] ?? '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${b64}${ext}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

interface Envelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result: T;
}

export interface CloudflareCallOptions {
  /** A raw body (KV value, multipart form) in place of JSON. */
  raw?: RequestInit['body'];
  contentType?: string;
  /** Statuses that return `undefined` in place of an error, for example 404 for a missing value. */
  allow?: number[];
  /** A bearer in place of `apiToken`, for example the upload JWT of a Pages project. */
  token?: string;
}

export class CloudflareApi {
  readonly config: CloudflareConfig;

  constructor(
    cfg: Record<string, unknown>,
    private readonly fetchFn: typeof fetch,
    private readonly capability: Capability,
  ) {
    this.config = cloudflareConfig.parse(cfg);
  }

  /** The account id. Throws with `context.key` when the config has none. */
  account(): string {
    if (this.config.accountId === undefined) throw missingKey('cloudflare', this.capability, 'accountId');
    return encodeURIComponent(this.config.accountId);
  }

  /** The zone id. Throws with `context.key` when the config has none. */
  zone(): string {
    if (this.config.zoneId === undefined) throw missingKey('cloudflare', this.capability, 'zoneId');
    return encodeURIComponent(this.config.zoneId);
  }

  /**
   * Sends one request and returns the raw response. Throws `edge.cloudflare.request` when no
   * response comes and `edge.cloudflare.redirect` for a 3xx, which is never followed.
   */
  async send(method: string, path: string, init: { body?: RequestInit['body']; contentType?: string; token?: string } = {}): Promise<Response> {
    const headers: Record<string, string> = { authorization: `Bearer ${init.token ?? this.config.apiToken}` };
    if (init.contentType) headers['content-type'] = init.contentType;
    return edgeRequest(this.fetchFn, {
      supplier: 'cloudflare',
      label: 'Cloudflare',
      method,
      url: `${this.config.apiBase}${path}`,
      path,
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
    });
  }

  /** Calls the API and returns `result`. Throws `edge.cloudflare.request` with the status and the Cloudflare error codes. */
  async call<T>(method: string, path: string, body?: unknown, opts: CloudflareCallOptions = {}): Promise<T> {
    const res = await this.send(method, path, {
      ...(opts.raw !== undefined ? { body: opts.raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(opts.contentType !== undefined ? { contentType: opts.contentType } : body !== undefined ? { contentType: 'application/json' } : {}),
      ...(opts.token !== undefined ? { token: opts.token } : {}),
    });
    if (opts.allow?.includes(res.status)) return undefined as T;
    const text = await res.text();
    let env: Envelope<T> | undefined;
    try {
      env = text === '' ? undefined : (JSON.parse(text) as Envelope<T>);
    } catch (cause) {
      throw new LaunchwrightError('edge.cloudflare.request', `Cloudflare ${method} ${path} returned ${res.status} with a body that is not JSON`, {
        cause,
        context: { method, path, status: res.status },
      });
    }
    if (!res.ok || (env !== undefined && env.success === false)) {
      const errors = env?.errors ?? [];
      const detail = errors.map((e) => `${e.code} ${e.message}`).join('; ') || 'no error detail';
      throw new LaunchwrightError('edge.cloudflare.request', `Cloudflare ${method} ${path} returned ${res.status}: ${detail}`, {
        context: { method, path, status: res.status, codes: errors.map((e) => e.code) },
      });
    }
    return env?.result as T;
  }
}

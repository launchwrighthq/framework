// A small client over the Bunny API (https://docs.bunny.net/reference/bunnynet-api-overview).
// The core API (pull zones, DNS, storage zones, Edge Scripting, Shield, load balancers) is
// `https://api.bunny.net` with the account API key in the `AccessKey` header. Bunny Stream is
// `https://video.bunnycdn.com` with the API key of the video library. An error never carries a key.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Capability } from './capabilities.mts';
import { missingKey, requireKey } from './driver.mts';
import { edgeRequest } from './provider-fetch.mts';

export const BUNNY_API = 'https://api.bunny.net';
export const BUNNY_VIDEO_API = 'https://video.bunnycdn.com';

const id = z.union([z.number().int().positive(), z.string().regex(/^\d+$/, 'must be a number')]).optional();

/** The keys that the Bunny drivers share (`edge.providers.bunny`). Each driver checks the keys that it needs. */
export const bunnyConfig = z.looseObject({
  /** The account API key of the core API. */
  apiKey: z.string().min(1).optional(),
  /** The pull zone of cdn, signedUrl, purge, customHostnames, images and zoneConfig. */
  pullZoneId: id,
  apiBase: z.url().default(BUNNY_API),
  videoBase: z.url().default(BUNNY_VIDEO_API),
});
export type BunnyConfig = z.infer<typeof bunnyConfig>;

export interface BunnyCallOptions {
  /** `video` calls Bunny Stream with `videoApiKey`. Default `core`. */
  service?: 'core' | 'video';
  /** Statuses that return `undefined` in place of an error, for example 404 for a missing video. */
  allow?: number[];
}

/** The pull zone as the API gives it. Only the fields that the drivers read are named. */
export interface BunnyPullZone {
  Id: number;
  Name: string;
  OriginUrl?: string | null;
  Hostnames?: Array<{ Id?: number; Value: string; HasCertificate?: boolean; IsSystemHostname?: boolean }> | null;
  [field: string]: unknown;
}

export class BunnyApi {
  readonly config: BunnyConfig;

  constructor(
    private readonly cfg: Record<string, unknown>,
    private readonly fetchFn: typeof fetch,
    private readonly capability: Capability,
  ) {
    this.config = bunnyConfig.parse(cfg);
  }

  /** The account API key. Throws with `context.key` when the config has none. */
  apiKey(): string {
    if (this.config.apiKey === undefined) throw missingKey('bunny', this.capability, 'apiKey');
    return this.config.apiKey;
  }

  /** A required key of the driver config as text, for example `pullZoneId`. */
  need(key: string): string {
    return requireKey(this.cfg, 'bunny', this.capability, key);
  }

  /** The pull zone id, URL-encoded. */
  pullZone(): string {
    return encodeURIComponent(this.need('pullZoneId'));
  }

  /** Reads the pull zone of the config. */
  pullZoneModel(): Promise<BunnyPullZone> {
    return this.call<BunnyPullZone>('GET', `/pullzone/${this.pullZone()}`);
  }

  /** Calls the API and returns the parsed JSON body, or undefined for an empty body. Throws `edge.bunny.request`. */
  async call<T>(method: string, path: string, body?: unknown, opts: BunnyCallOptions = {}): Promise<T> {
    const video = opts.service === 'video';
    const base = video ? this.config.videoBase : this.config.apiBase;
    const headers: Record<string, string> = { accesskey: video ? this.need('videoApiKey') : this.apiKey(), accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await edgeRequest(this.fetchFn, {
      supplier: 'bunny',
      label: 'Bunny',
      method,
      url: `${base}${path}`,
      path,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (opts.allow?.includes(res.status)) return undefined as T;
    const text = await res.text();
    if (!res.ok) {
      throw new LaunchwrightError('edge.bunny.request', `Bunny ${method} ${path} returned ${res.status}: ${errorDetail(text)}`, {
        context: { method, path, status: res.status },
      });
    }
    if (text === '') return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (cause) {
      throw new LaunchwrightError('edge.bunny.request', `Bunny ${method} ${path} returned ${res.status} with a body that is not JSON`, {
        cause,
        context: { method, path, status: res.status },
      });
    }
  }
}

/** The message of a Bunny error body (`ApiErrorData` or `StatusModel`), cut to 200 characters. */
function errorDetail(text: string): string {
  if (text === '') return 'no error detail';
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    if (err instanceof SyntaxError) return text.slice(0, 200);
    throw err;
  }
  const p = parsed as { ErrorKey?: string; Message?: string; message?: string };
  return [p.ErrorKey, p.Message ?? p.message].filter((x) => typeof x === 'string' && x !== '').join(' ').slice(0, 200) || text.slice(0, 200);
}

/** The hostname of an origin URL: `https://origin.example.com/` gives `origin.example.com`. */
export function originHost(url: string | null | undefined): string | null {
  if (url === null || url === undefined || url === '') return null;
  return url.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
}

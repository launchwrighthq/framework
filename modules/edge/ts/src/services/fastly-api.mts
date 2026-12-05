// A small client over the Fastly API (https://www.fastly.com/documentation/reference/api/).
// Version config follows the Fastly version model: read the active version; to write, clone it,
// change the clone, then activate the clone. An error never carries the token.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Capability } from './capabilities.mts';
import { missingKey } from './driver.mts';
import { edgeRequest } from './provider-fetch.mts';

export const FASTLY_API = 'https://api.fastly.com';

/** The keys that every Fastly driver shares (`edge.providers.fastly`). */
export const fastlyConfig = z.looseObject({
  /** An API token with the scopes of the capabilities in use. It goes only into the `Fastly-Key` header. */
  apiToken: z.string().min(1),
  /** The service of domains, backends, directors, settings, purges and the Compute package. */
  serviceId: z.string().min(1).optional(),
  apiBase: z.url().default(FASTLY_API),
});
export type FastlyConfig = z.infer<typeof fastlyConfig>;

type FormValue = string | number | boolean;

export interface FastlyCallOptions {
  /** A form body (`application/x-www-form-urlencoded`), as the version config endpoints take. */
  form?: Record<string, FormValue>;
  /** A JSON body. */
  json?: unknown;
  /** The content type of a JSON body. Default `application/json`. */
  jsonType?: string;
  /** A raw body, for example a KV value or a multipart form. */
  raw?: RequestInit['body'];
  contentType?: string;
  headers?: Record<string, string>;
  /** Statuses that return `undefined` in place of an error, for example 404 for a missing value. */
  allow?: number[];
  /** Return the body as text, not JSON. */
  text?: boolean;
}

interface VersionWire {
  number: number;
  active: boolean;
  locked?: boolean;
}

export class FastlyApi {
  readonly config: FastlyConfig;

  constructor(
    cfg: Record<string, unknown>,
    private readonly fetchFn: typeof fetch,
    private readonly capability: Capability,
  ) {
    this.config = fastlyConfig.parse(cfg);
  }

  /** The service id. Throws with `context.key` when the config has none. */
  service(): string {
    if (this.config.serviceId === undefined) throw missingKey('fastly', this.capability, 'serviceId');
    return encodeURIComponent(this.config.serviceId);
  }

  /** Calls the API. Throws `edge.fastly.request` with the status and the Fastly message. */
  async call<T>(method: string, path: string, opts: FastlyCallOptions = {}): Promise<T> {
    const headers: Record<string, string> = { 'fastly-key': this.config.apiToken, accept: 'application/json', ...opts.headers };
    let body: RequestInit['body'] | undefined;
    if (opts.form !== undefined) {
      body = new URLSearchParams(Object.entries(opts.form).map(([k, v]): [string, string] => [k, String(v)])).toString();
      headers['content-type'] = 'application/x-www-form-urlencoded';
    } else if (opts.json !== undefined) {
      body = JSON.stringify(opts.json);
      headers['content-type'] = opts.jsonType ?? 'application/json';
    } else if (opts.raw !== undefined) {
      body = opts.raw;
      if (opts.contentType !== undefined) headers['content-type'] = opts.contentType;
    }
    const res = await edgeRequest(this.fetchFn, {
      supplier: 'fastly',
      label: 'Fastly',
      method,
      url: `${this.config.apiBase}${path}`,
      path,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
    if (opts.allow?.includes(res.status)) return undefined as T;
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 200);
      try {
        const err = JSON.parse(text) as { msg?: string; detail?: string; title?: string; errors?: Array<{ title?: string; detail?: string }> };
        detail = [err.msg ?? err.title, err.detail, ...(err.errors ?? []).map((e) => e.detail ?? e.title)].filter(Boolean).join(': ') || detail;
      } catch (cause) {
        if (!(cause instanceof SyntaxError)) throw cause;
      }
      throw new LaunchwrightError('edge.fastly.request', `Fastly ${method} ${path} returned ${res.status}: ${detail || 'no error detail'}`, {
        context: { method, path, status: res.status },
      });
    }
    if (opts.text) return text as T;
    if (text === '') return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (cause) {
      throw new LaunchwrightError('edge.fastly.request', `Fastly ${method} ${path} returned ${res.status} with a body that is not JSON`, {
        cause,
        context: { method, path, status: res.status },
      });
    }
  }

  /** The number of the active version of the service. Throws `edge.fastly.version` when no version is active. */
  async activeVersion(): Promise<number> {
    const versions = await this.call<VersionWire[]>('GET', `/service/${this.service()}/version`);
    const active = versions.find((v) => v.active);
    if (active === undefined) {
      throw new LaunchwrightError('edge.fastly.version', `Fastly service ${this.config.serviceId ?? ''} has no active version`, {
        context: { serviceId: this.config.serviceId },
      });
    }
    return active.number;
  }

  /** The path of a version: `/service/{id}/version/{n}`. */
  versionPath(version: number): string {
    return `/service/${this.service()}/version/${version}`;
  }

  /** Clones the active version, runs `change` on the clone, then activates it. Returns the new version number. */
  async editVersion(change: (version: number) => Promise<void>): Promise<number> {
    const active = await this.activeVersion();
    const clone = await this.call<VersionWire>('PUT', `${this.versionPath(active)}/clone`);
    await change(clone.number);
    await this.call<VersionWire>('PUT', `${this.versionPath(clone.number)}/activate`);
    return clone.number;
  }
}

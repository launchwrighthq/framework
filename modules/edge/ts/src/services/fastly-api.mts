// A small client over the Fastly API (https://www.fastly.com/documentation/reference/api/).
// Version config follows the Fastly version model: read the active version; to write, clone it,
// change the clone, then activate the clone. An error never carries the token.
import { createHmac } from 'node:crypto';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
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

/** The S3 credentials of Fastly Object Storage. */
export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}

const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest();

/** The `x-amz-date` form of a time: `20150830T123600Z`. */
export function amzDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * AWS Signature Version 4 of a request with an empty or text body, for the S3 API of Fastly
 * Object Storage. `headers` must hold `host` and `x-amz-date`; every header in it is signed.
 * Returns the `authorization` header value.
 */
export function sigV4Authorization(
  creds: SigV4Credentials,
  req: { method: string; path: string; query?: string; headers: Record<string, string>; payloadHash: string },
): string {
  const date = req.headers['x-amz-date'];
  if (date === undefined) throw new LaunchwrightError('edge.fastly.sigv4', 'SigV4 needs the x-amz-date header');
  const names = Object.keys(req.headers)
    .map((h) => h.toLowerCase())
    .sort();
  const lower = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')]));
  const canonicalRequest = [
    req.method,
    req.path,
    req.query ?? '',
    names.map((n) => `${n}:${lower[n]}\n`).join(''),
    names.join(';'),
    req.payloadHash,
  ].join('\n');
  const day = date.slice(0, 8);
  const scope = `${day}/${creds.region}/${creds.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, day), creds.region), creds.service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
}

/** The SHA-256 of an empty body, in hex. */
export const EMPTY_SHA256 = sha256('');

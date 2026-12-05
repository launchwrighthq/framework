// The headers that the edge owns: geo of the request and the origin secret on the way to the
// origin; security headers and the cookie domain on the way back. The `http` module sets the
// release header from the stamp of the edge app.

/** The geo of a request, as the runtime gives it. */
export interface GeoInfo {
  country?: string;
  city?: string;
  region?: string;
  latitude?: string | number;
  longitude?: string | number;
  timezone?: string;
}

/** The request headers of the geo fields. The `auth` place reader takes these names in config `auth.edge`. */
export const GEO_HEADERS = {
  country: 'x-lw-geo-country',
  city: 'x-lw-geo-city',
  region: 'x-lw-geo-region',
  latitude: 'x-lw-geo-lat',
  longitude: 'x-lw-geo-lon',
  timezone: 'x-lw-geo-timezone',
} as const satisfies Record<keyof GeoInfo, string>;

/** The response header of the release id. Every edge answer carries the release of the edge stamp. */
export const RELEASE_HEADER = 'x-lw-release';

/** The default header of the origin secret: the default of `originAuth` of the `http` module. */
export const ORIGIN_SECRET_HEADER = 'x-origin-auth';

export interface OriginHeaderOptions {
  /** The shared secret that `originAuth` of `http` checks. A function reads it at run time. */
  secret?: { header?: string; value: string | (() => string) };
  /**
   * Adds the geo headers. `true` reads `request.cf` of Cloudflare Workers. A function reads the
   * geo of another runtime.
   */
  geo?: boolean | ((req: Request) => GeoInfo | undefined);
}

/** The geo of Cloudflare Workers: `request.cf`. */
export function workersGeo(req: Request): GeoInfo | undefined {
  return (req as Request & { cf?: GeoInfo }).cf;
}

/**
 * The headers of a request to the origin. A client copy of an edge-owned header (each geo header
 * and the secret header) goes first, so a caller cannot forge one. Then the edge sets its own
 * values. A text value is percent-encoded, so a city with non-ASCII letters stays one header.
 */
export function originHeaders(req: Request, headers: Headers, opts: OriginHeaderOptions): void {
  const secretHeader = opts.secret?.header ?? ORIGIN_SECRET_HEADER;
  if (opts.secret !== undefined) headers.delete(secretHeader);
  if (opts.geo !== undefined && opts.geo !== false) {
    for (const name of Object.values(GEO_HEADERS)) headers.delete(name);
    const geo = typeof opts.geo === 'function' ? opts.geo(req) : workersGeo(req);
    for (const [field, name] of Object.entries(GEO_HEADERS) as Array<[keyof GeoInfo, string]>) {
      const value = geo?.[field];
      if (value === undefined || value === null || value === '') continue;
      headers.set(name, typeof value === 'number' ? String(value) : encodeURIComponent(value));
    }
  }
  if (opts.secret !== undefined) {
    const value = typeof opts.secret.value === 'function' ? opts.secret.value() : opts.secret.value;
    headers.set(secretHeader, value);
  }
}

export interface ResponseHeaderOptions {
  /** A Content-Security-Policy for responses that set none. */
  csp?: string;
  /** Send the policy as `Content-Security-Policy-Report-Only`. Default false. */
  cspReportOnly?: boolean;
  /** The origins that may frame the pages: a `frame-ancestors` directive. `[]` gives `'none'`. */
  frameAncestors?: readonly string[];
  /** Rewrites the `Domain` of each `Set-Cookie`, for example `.example.com` so the API host and the app host share a session. */
  cookieDomain?: string;
  /** Refused: the edge app sends the release id of its stamp. */
  release?: never;
}

/** The policy of `csp` and `frameAncestors`, or undefined for neither. */
export function policyOf(opts: ResponseHeaderOptions): string | undefined {
  const parts: string[] = [];
  if (opts.csp !== undefined && opts.csp.trim() !== '') parts.push(opts.csp.trim().replace(/;\s*$/, ''));
  if (opts.frameAncestors !== undefined) parts.push(`frame-ancestors ${opts.frameAncestors.length === 0 ? "'none'" : opts.frameAncestors.join(' ')}`);
  return parts.length === 0 ? undefined : parts.join('; ');
}

/** A `Set-Cookie` value with its `Domain` attribute replaced by `domain`. */
export function withCookieDomain(cookie: string, domain: string): string {
  const parts = cookie.split(';').filter((p, i) => i === 0 || !/^\s*domain=/i.test(p));
  return `${parts.join(';')}; Domain=${domain}`;
}

/**
 * The response with the edge headers: the security headers when the response has none of its own
 * (`X-Content-Type-Options`, `Referrer-Policy`, the policy) and the cookie domain.
 * A `__Host-` cookie keeps its attributes, because a `Domain` would void it.
 */
export function responseHeaders(res: Response, opts: ResponseHeaderOptions): Response {
  const headers = new Headers(res.headers);
  if (!headers.has('x-content-type-options')) headers.set('x-content-type-options', 'nosniff');
  if (!headers.has('referrer-policy')) headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  const policy = policyOf(opts);
  const policyHeader = opts.cspReportOnly === true ? 'content-security-policy-report-only' : 'content-security-policy';
  if (policy !== undefined && !headers.has('content-security-policy') && !headers.has('content-security-policy-report-only')) headers.set(policyHeader, policy);
  if (opts.cookieDomain !== undefined) {
    const cookies = res.headers.getSetCookie();
    if (cookies.length > 0) {
      headers.delete('set-cookie');
      for (const c of cookies) headers.append('set-cookie', c.startsWith('__Host-') ? c : withCookieDomain(c, opts.cookieDomain));
    }
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

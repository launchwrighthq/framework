// API versioning: a retired version answers 410, a deprecated one sends Deprecation and Sunset.
import type { Middleware, RequestContext } from '@launchwrighthq/http';
import type { VersionConfig } from '../config.mts';

const VERSION = /^[a-z0-9][a-z0-9.-]*$/;

/**
 * The address that replaces the request path: the same path in the replacement version, or the
 * replacement URL. A route without a version segment gets the segment at its place.
 */
export function replacementUrl(ctx: RequestContext, version: string, replacement: string): string {
  if (!VERSION.test(replacement)) return replacement;
  const marker = `/${version}`;
  const path = ctx.url.pathname;
  const base = ctx.route?.versionBase;
  if (base !== undefined) {
    // `base` is a pattern such as `/orgs/:org`, so it marks a count of segments and not a length.
    const parts = path.split('/');
    const at = base.split('/').length;
    return [...parts.slice(0, at), replacement, ...parts.slice(at)].join('/');
  }
  const at = path.indexOf(`${marker}/`) >= 0 ? path.indexOf(`${marker}/`) : path.endsWith(marker) ? path.length - marker.length : -1;
  if (at < 0) return `/${replacement}`;
  return `${path.slice(0, at)}/${replacement}${path.slice(at + marker.length)}`;
}

/** The `Deprecation` value of RFC 9745: `@<unix seconds>`, or `true` without a date. */
function deprecationValue(state: VersionConfig): string {
  return state.deprecatedAt === undefined ? 'true' : `@${Math.floor(Date.parse(state.deprecatedAt) / 1000)}`;
}

/** The headers of a deprecated version. */
export function deprecationHeaders(ctx: RequestContext, version: string, state: VersionConfig): Record<string, string> {
  const headers: Record<string, string> = { deprecation: deprecationValue(state) };
  if (state.sunset !== undefined) headers.sunset = new Date(state.sunset).toUTCString();
  if (state.replacement !== undefined) headers.link = `<${replacementUrl(ctx, version, state.replacement)}>; rel="successor-version"`;
  return headers;
}

/**
 * A middleware for every request (bound in `HTTP_MIDDLEWARE`). A route of a retired version gives
 * 410 `api.version.retired` with a `Link` to the replacement. A route of a deprecated version gets
 * `Deprecation`, `Sunset` and `Link` headers.
 */
export function versionGate(versions: () => Record<string, VersionConfig>): Middleware {
  return async (ctx, next) => {
    const version = ctx.route?.version;
    const state = version === undefined ? undefined : versions()[version];
    if (version === undefined || state === undefined || state.status === 'active') return next();
    if (state.status === 'retired') {
      const headers: Record<string, string> = {};
      let message = `API ${version} is retired.`;
      if (state.replacement !== undefined) {
        const target = replacementUrl(ctx, version, state.replacement);
        headers.link = `<${target}>; rel="successor-version"`;
        message += ` Use ${target}.`;
      }
      const body = { error: { code: 'api.version.retired', message, ...(headers.link ? { replacement: replacementUrl(ctx, version, state.replacement ?? '') } : {}) } };
      return Response.json(body, { status: 410, headers });
    }
    const res = await next();
    const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
    for (const [name, value] of Object.entries(deprecationHeaders(ctx, version, state))) copy.headers.set(name, value);
    return copy;
  };
}

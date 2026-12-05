// The security headers that `buildHonoApp` adds to every answer. A response that sets one of them
// keeps its own value, so a route such as a storage object or an OG image can send a stricter one.
import { z } from '@launchwrighthq/kernel';
import { withHeaders } from './context.mts';
import type { RouteEntry } from './routes.mts';

const value = z.union([z.string().min(1), z.literal(false)]);

/**
 * Config section `http.securityHeaders`. Each key is the value of its header, or `false` to send
 * none. `strictTransportSecurity` goes only to a deployed environment (`kernel.deployedEnvs`), so a
 * laptop on plain HTTP never pins HTTPS. A route or a group `csp` option replaces
 * `contentSecurityPolicy`. The default policy limits framing, plugins and the base URL, and leaves
 * scripts and styles to the project.
 */
export const securityHeadersConfig = z
  .strictObject({
    contentSecurityPolicy: value.default("frame-ancestors 'self'; object-src 'none'; base-uri 'self'"),
    strictTransportSecurity: value.default('max-age=31536000; includeSubDomains'),
    contentTypeOptions: z.union([z.literal('nosniff'), z.literal(false)]).default('nosniff'),
    referrerPolicy: value.default('strict-origin-when-cross-origin'),
    frameOptions: z.union([z.enum(['DENY', 'SAMEORIGIN']), z.literal(false)]).default('SAMEORIGIN'),
  })
  .prefault({});
export type SecurityHeadersConfig = z.infer<typeof securityHeadersConfig>;

/** Adds the security headers to the answer of a route, or of no route (a 404). */
export type SecurityHeaders = (res: Response, route: RouteEntry | undefined) => Response;

/** The headers of config `cfg` without the CSP. `deployed` adds `Strict-Transport-Security`. */
function fixedHeaders(cfg: SecurityHeadersConfig, deployed: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (deployed && cfg.strictTransportSecurity !== false) out['strict-transport-security'] = cfg.strictTransportSecurity;
  if (cfg.contentTypeOptions !== false) out['x-content-type-options'] = cfg.contentTypeOptions;
  if (cfg.referrerPolicy !== false) out['referrer-policy'] = cfg.referrerPolicy;
  if (cfg.frameOptions !== false) out['x-frame-options'] = cfg.frameOptions;
  return out;
}

/**
 * Policy `policy` with `sources` added to its `frame-ancestors` directive, or a policy of that
 * directive alone when `policy` is `false`. A document that another site frames, such as a Telegram
 * Mini App inside Telegram Web, sends it: browsers ignore `X-Frame-Options` when the policy names
 * `frame-ancestors`.
 */
export function withFrameAncestors(policy: string | false, sources: readonly string[]): string {
  const directives = policy === false ? [] : policy.split(';').map((d) => d.trim()).filter((d) => d !== '');
  const at = directives.findIndex((d) => /^frame-ancestors(\s|$)/i.test(d));
  const current = at === -1 ? ["'self'"] : (directives[at] ?? '').split(/\s+/).slice(1).filter((s) => s !== "'none'");
  const merged = `frame-ancestors ${[...new Set([...current, ...sources])].join(' ')}`;
  if (at === -1) directives.unshift(merged);
  else directives[at] = merged;
  return directives.join('; ');
}

/** The security headers of config `cfg`. A header that the response holds already stays as it is. */
export function securityHeaders(cfg: SecurityHeadersConfig, deployed: boolean): SecurityHeaders {
  const fixed = fixedHeaders(cfg, deployed);
  return (res, route) => {
    const csp = route?.csp ?? cfg.contentSecurityPolicy;
    const all = csp === false ? fixed : { ...fixed, 'content-security-policy': csp };
    const missing = Object.entries(all).filter(([name]) => !res.headers.has(name));
    if (missing.length === 0) return res;
    try {
      for (const [name, v] of missing) res.headers.set(name, v);
      return res;
    } catch (err) {
      // A response with immutable headers, such as `Response.redirect`, becomes a copy.
      if (!(err instanceof TypeError)) throw err;
      return withHeaders(res, Object.fromEntries(missing));
    }
  };
}

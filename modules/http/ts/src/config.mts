import { z } from '@launchwrighthq/kernel';
import { parseCidr } from './services/address.mts';
import { TRUSTED_PROXY_PRESETS } from './services/client-ip.mts';
import { FORWARD_KEY_MIN } from './services/forward-sign.mts';
import { isBaseUrl } from './services/forward-targets.mts';
import { parseSize } from './services/limits.mts';
import { FORWARD_TARGET } from './services/routes.mts';
import { securityHeadersConfig } from './services/security-headers.mts';
import { traceConfig } from './services/trace.mts';

function valid(check: (v: never) => unknown): (v: unknown) => boolean {
  return (v) => {
    try {
      check(v as never);
      return true;
    } catch (err) {
      if (err instanceof Error) return false;
      throw err;
    }
  };
}

const size = z.union([z.number().int().positive(), z.string()]).refine(valid(parseSize), { message: 'must be a byte count or a size such as 1mb' });

const proxyEntry = z.string().refine((v) => Object.hasOwn(TRUSTED_PROXY_PRESETS, v) || valid(parseCidr)(v), { message: 'must be an IP address, a CIDR range or a preset such as cloudflare' });

const corsRule = {
  origins: z.union([z.literal('*'), z.array(z.string().min(1))]),
  methods: z.array(z.string()).optional(),
  headers: z.array(z.string()).optional(),
  /** Response headers that the browser may read. The default lists `x-lw-release`, which the client release watch reads. */
  exposeHeaders: z.array(z.string()).default(['x-lw-release']),
  credentials: z.boolean().default(false),
  maxAge: z.number().int().nonnegative().default(600),
  /** The status of a granted preflight. */
  preflightStatus: z.number().int().min(200).max(299).default(204),
  /** `empty` answers an OPTIONS request with no grant with `preflightStatus` and no CORS headers. */
  ungranted: z.enum(['refuse', 'empty']).default('refuse'),
  /** Also send the grant headers on the error answer of a step that throws after the CORS step. */
  grantErrors: z.boolean().default(false),
};

/**
 * Config section `http`. `cors` turns CORS on for every request. The keys `storage` and `routes`
 * moved to `storage.http`, and a value there fails at boot with the new key.
 */
export const httpConfig = z.strictObject({
  /**
   * Addresses, CIDR ranges or preset names of trusted proxies. `clientIp` reads `X-Forwarded-For`
   * only through them. The preset `cloudflare` gives the published Cloudflare ranges.
   */
  trustedProxies: z.array(proxyEntry).default([]),
  /**
   * A header that holds the client address, such as `cf-connecting-ip`. `clientIp` reads it only
   * from a direct peer in `peers`, else it walks `X-Forwarded-For`.
   */
  clientIpHeader: z
    .strictObject({
      name: z.string().regex(/^[a-z0-9-]+$/, 'must be a lower case header name'),
      peers: z.array(proxyEntry).min(1),
    })
    .optional(),
  /**
   * Origin auth from the edge: a request to a guarded path must carry `header` with one of
   * `secrets`. The health route is always exempt. Without `origin`, no request is checked.
   */
  origin: z
    .strictObject({
      header: z.string().regex(/^[a-z0-9-]+$/, 'must be a lower case header name').default('x-origin-auth'),
      secrets: z.array(z.string().min(16, 'must be 16 characters or more')).min(1),
      paths: z.array(z.string().regex(/^\//, 'must start with /')).default(['/']),
      exempt: z.array(z.string().regex(/^\//, 'must start with /')).default([]),
    })
    .optional(),
  /** Read the host from `X-Forwarded-Host` of a trusted proxy or of a request with a valid origin secret. */
  forwardedHost: z.boolean().default(false),
  /** Refuse an ambiguous request path (`\`, `%2f`, `%5c`, `//`, `.` or `..` segments) with 400. */
  strictPath: z.boolean().default(false),
  /** The largest request body of a route without its own `bodyLimit`. */
  bodyLimit: size.default('1mb'),
  /** The answer of the body limit to a body that is too large. */
  bodyLimitRefusal: z
    .strictObject({
      status: z.number().int().min(400).max(499).default(413),
      code: z.string().min(1).default('http.body.too_large'),
      message: z.string().min(1).optional(),
    })
    .prefault({}),
  /** The longest time for a response of a route without its own `timeout`, in milliseconds. */
  timeoutMs: z.number().int().positive().default(30_000),
  /** The CSRF check of a route without its own `csrf` option: `true` (double submit), `'origin'` or `false`. */
  csrf: z.union([z.boolean(), z.literal('origin')]).default(true),
  /**
   * The origin check of `csrf: 'origin'`. Without `origins`, the origins of the CORS rules of the
   * route may write. `sameHost: false` refuses the request host, and `httpsHosts` takes only an
   * `https` origin of those hosts.
   */
  csrfOrigin: z
    .strictObject({
      origins: z.array(z.string().min(1)).optional(),
      sameHost: z.boolean().default(true),
      httpsHosts: z.array(z.string().min(1)).default([]),
    })
    .prefault({}),
  cors: z.strictObject(corsRule).optional(),
  /**
   * CORS rules by path prefix, such as `/v1/`. The first rule with a prefix of the request path
   * applies. A path that no rule matches gets `cors`.
   */
  corsRules: z.array(z.strictObject({ paths: z.array(z.string().regex(/^\//, 'must start with /')).min(1), ...corsRule })).default([]),
  storage: z.undefined({ message: 'moved to storage.http' }).optional(),
  /**
   * Admission classes. `classes.<name>.maxInFlight` caps the requests in flight per
   * process (0: no cap). It adds a class or replaces a built-in one: `critical` (no cap), `default`
   * and `bulk` (from the cgroup sizing). A full class answers 503 with `Retry-After: retryAfterSeconds`.
   */
  admission: z
    .strictObject({
      retryAfterSeconds: z.number().int().positive().default(1),
      classes: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower case letters, digits and -'), z.strictObject({ maxInFlight: z.number().int().nonnegative() })).default({}),
    })
    .prefault({}),
  /**
   * The socket timeouts of the Node server. `keepAliveTimeoutMs` stays above the idle time of the
   * proxy in front (an AWS ALB idles 60 s), so the proxy never reuses a socket that Node closed.
   * `overrideGlobalObjects: false` keeps the platform `Request` and `Response` classes.
   */
  server: z
    .strictObject({
      keepAliveTimeoutMs: z.number().int().nonnegative().default(65_000),
      headersTimeoutMs: z.number().int().positive().default(66_000),
      overrideGlobalObjects: z.boolean().default(true),
    })
    .prefault({})
    .refine((s) => s.keepAliveTimeoutMs === 0 || s.headersTimeoutMs > s.keepAliveTimeoutMs, {
      message: 'headersTimeoutMs must be larger than keepAliveTimeoutMs',
      path: ['headersTimeoutMs'],
    }),
  /** The shared HTTP client `HTTP_CLIENT`: retries of an idempotent method, backoff and the total deadline. */
  client: z
    .strictObject({
      retries: z.number().int().nonnegative().default(3),
      baseDelayMs: z.number().int().positive().default(200),
      maxDelayMs: z.number().int().positive().default(5_000),
      deadlineMs: z.number().int().positive().default(30_000),
    })
    .prefault({}),
  /**
   * The health route `GET <path>`: 200 when every health check passes, 503 during the drain or
   * after a failed check. `cacheMs` keeps the check results, so a flood of calls runs them once per window.
   */
  health: z
    .strictObject({
      enabled: z.boolean().default(true),
      path: z.string().regex(/^\/[^?#]*$/, 'must be a path such as /health').default('/health'),
      cacheMs: z.number().int().nonnegative().max(60_000).default(1_000),
    })
    .prefault({}),
  /** The route `GET /version`: the stamp `{ version, release, commit, builtAt }`. Turn it off when the project has its own `/version`. */
  version: z.strictObject({ enabled: z.boolean().default(true) }).prefault({}),
  /**
   * The forward route groups. `key` signs the actor header of the `hmac` driver, 32 characters or
   * more. `auth` names the forward auth driver, and `drivers` holds the config of each driver.
   * `targets` maps each app process `<app>.<process>` to its base URL: the dev port in `lw dev`, the
   * service name in a `compose-ssh` target.
   */
  forward: z
    .strictObject({
      key: z.string().min(FORWARD_KEY_MIN, `must be ${FORWARD_KEY_MIN} characters or more`).optional(),
      auth: z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be a driver name such as hmac').default('hmac'),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
      targets: z
        .record(z.string().regex(FORWARD_TARGET, 'must be <app>.<process>'), z.string().refine(isBaseUrl, { message: 'must be an http or https URL with no path, such as http://admin:8000' }))
        .default({}),
    })
    .prefault({}),
  routes: z.undefined({ message: 'moved to storage.http' }).optional(),
  /** The security headers of every answer. A key set to `false` sends no such header. */
  securityHeaders: securityHeadersConfig,
  /** Whose `traceparent` and `x-request-id` a request continues: `proxy`, `always` or `never`. */
  trace: traceConfig,
});
export type HttpConfig = z.infer<typeof httpConfig>;

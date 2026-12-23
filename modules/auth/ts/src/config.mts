import { type Handler, type RequestContext, routeLimitsConfig } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { APP_VERSION_MAX } from './services/devices.mts';

const handler = z.custom<Handler>(
  (v) => typeof v === 'function' || (typeof v === 'object' && v !== null && typeof (v as { handle?: unknown }).handle === 'function'),
  { message: 'must be a handler function or an object with a handle() function' },
);

/** The surfaces that a handoff and a link go to. */
export type HandoffTarget = 'web' | 'pwa' | 'telegram' | 'app';

/**
 * Gives the URL of a handoff target for one request, with `{token}`, for example per brand. Without
 * a URL, `web` and `pwa` take their default, and another target answers 400 `auth.handoff.target`.
 */
export type HandoffUrlResolver = (ctx: RequestContext, target: HandoffTarget) => string | undefined | Promise<string | undefined>;

const handoffUrl = z.union([z.string(), z.custom<HandoffUrlResolver>((v) => typeof v === 'function', 'must be a URL with {token} or a function of the request')]);

const ms = z.number().int().positive();

const OIDC_COOKIE_SECONDS = 600;
const LINK_CSRF_SECONDS = 3600;

/** The default life of each link token kind. */
const LINK_TTL_DEFAULTS = {
  connect: 10 * 60_000,
  'web-login': 10 * 60_000,
  'pwa-claim': 7 * 86_400_000,
  'visitor-sign-in': 10 * 60_000,
  'app-link': 10 * 60_000,
  'password-reset': 60 * 60_000,
  invite: 7 * 86_400_000,
};

/**
 * Config section `auth`.
 * - `secret` (required): 32 or more characters. It signs the trusted-browser cookie, the
 *   second-factor cookie and the OIDC cookie, and keys the email-code HMAC.
 * - `methods`: the sign-in methods. Only a method in `drivers` (or `default`) can be used.
 */
export const authConfig = z.strictObject({
  secret: z.string().min(32, 'must have 32 or more characters'),
  methods: z
    .strictObject({
      default: z.string().default('magic-link'),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    })
    .default({ default: 'magic-link', drivers: {} }),
  sessions: z
    .strictObject({
      cookie: z.string().default('__Host-lw_session'),
      /** A session ends when it is not used for this long. 7 days. */
      idleMs: ms.default(7 * 86_400_000),
      /** A session ends this long after sign-in, used or not. 30 days. */
      absoluteMs: ms.default(30 * 86_400_000),
      /** `last_seen_at` is written at most once per this time per session. */
      touchMs: ms.default(60_000),
      /** The absolute life of a session made with `remember: false`. 24 hours. */
      shortMs: ms.default(86_400_000),
      /**
       * More session audiences by name, such as `operator`. The keys above are the audience
       * `default`. A lifetime that an audience leaves out takes the value above.
       */
      audiences: z
        .record(
          z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be a lower-case name such as operator'),
          z.strictObject({
            cookie: z.string().min(1),
            idleMs: ms.optional(),
            absoluteMs: ms.optional(),
            touchMs: ms.optional(),
            shortMs: ms.optional(),
            /** True: a session of a user without a second factor reaches only the TOTP enrollment routes. */
            totpRequired: z.boolean().default(false),
          }),
        )
        .default({}),
    })
    .default({ cookie: '__Host-lw_session', idleMs: 7 * 86_400_000, absoluteMs: 30 * 86_400_000, touchMs: 60_000, shortMs: 86_400_000, audiences: {} }),
  identities: z
    .strictObject({
      /** True: a user holds at most one identity of each provider. A second one is refused with 409 `auth.identity.provider`. */
      onePerProvider: z.boolean().default(true),
      /** The providers of which a user may hold several while `onePerProvider` is true, such as `device`. */
      many: z.array(z.string().min(1)).default([]),
    })
    .default({ onePerProvider: true, many: [] }),
  devices: z
    .strictObject({
      /** A device report writes `last_seen_at` at most once per this time. 1 day. */
      touchMs: ms.default(86_400_000),
      /** The longest `appVersion` of a device report, in characters. A longer one is refused with 400. */
      appVersionMax: z.number().int().positive().default(APP_VERSION_MAX),
    })
    .default({ touchMs: 86_400_000, appVersionMax: APP_VERSION_MAX }),
  visitors: z
    .strictObject({
      cookie: z.string().default('__Host-lw_visitor'),
      /** The life of the visitor cookie. 365 days. */
      cookieMs: ms.default(365 * 86_400_000),
      /** A visitor row with no user is deleted after this many days. */
      retentionDays: z.number().int().positive().default(30),
      /** The life of a visitor claim in a PWA manifest. 7 days. */
      claimMs: ms.default(7 * 86_400_000),
    })
    .default({ cookie: '__Host-lw_visitor', cookieMs: 365 * 86_400_000, retentionDays: 30, claimMs: 7 * 86_400_000 }),
  linkTokens: z
    .strictObject({
      /** The life of each token kind, in milliseconds. */
      ttl: z
        .strictObject({
          connect: ms.default(10 * 60_000),
          'web-login': ms.default(10 * 60_000),
          'pwa-claim': ms.default(7 * 86_400_000),
          'visitor-sign-in': ms.default(10 * 60_000),
          'app-link': ms.default(10 * 60_000),
          'password-reset': ms.default(60 * 60_000),
          invite: ms.default(7 * 86_400_000),
        })
        .default(LINK_TTL_DEFAULTS),
    })
    .default({ ttl: LINK_TTL_DEFAULTS }),
  /** The URL of each handoff target, with `{token}` where the token goes, or a function of the request that gives it. `web` and `pwa` default to the origin. */
  handoff: z
    .strictObject({
      web: handoffUrl.optional(),
      pwa: handoffUrl.optional(),
      /** For example `https://t.me/my_bot/app?startapp=link_{token}`. */
      telegram: handoffUrl.optional(),
      /** For example `myapp://link?token={token}`. */
      app: handoffUrl.optional(),
    })
    .default({}),
  accounts: z
    .strictObject({
      /** The signed-in accounts of one browser. 1 turns multi-account off. */
      maxPerDevice: z.number().int().min(1).max(10).default(1),
      header: z
        .string()
        .regex(/^[A-Za-z0-9-]+$/, 'must be an HTTP header name')
        .optional()
        .describe('The request header, such as `x-app-account`, whose user id picks the acting account of one cookie request. Unset: the active account acts.'),
      headerValue: z
        .enum(['id', 'email'])
        .default('id')
        .describe('What the `accounts.header` value names: `id`, the user id, or `email`, the email of the user.'),
    })
    .default({ maxPerDevice: 1, headerValue: 'id' }),
  /**
   * The header names of a trusted proxy that carry the place. They count only when the request
   * came through an address of `http.trustedProxies`. `country` falls back to `countryHeader`.
   */
  edge: z
    .strictObject({
      country: z.string().optional(),
      city: z.string().optional(),
      region: z.string().optional(),
      timezone: z.string().optional(),
    })
    .default({}),
  timezone: z
    .strictObject({
      /** The zone of a user with no setting, no client report and no edge value. */
      default: z.string().default('UTC'),
    })
    .default({ default: 'UTC' }),
  events: z
    .strictObject({
      /** `auth_events` rows are purged after this many days. */
      retentionDays: z.number().int().positive().default(90),
    })
    .default({ retentionDays: 90 }),
  /**
   * The second factor of a sign-in and a step-up. `default` names a driver of `AUTH_SECOND_FACTORS`:
   * `totp` (built in) or a project driver added with `extend(name, factory)`.
   */
  secondFactor: z
    .strictObject({
      default: z.string().default('totp'),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
      /** How long a passed step-up holds for the session. 5 minutes. 0 asks each time. */
      stepUpMs: z.number().int().min(0).default(5 * 60_000),
    })
    .default({ default: 'totp', drivers: {}, stepUpMs: 5 * 60_000 }),
  /** `false` turns invites off: the invite call answers 404 `auth.invite.off`, and auth needs no mail for it. */
  invites: z
    .union([
      z.literal(false),
      z.strictObject({
        /** The page of the invite link, with `{token}`. Default `<origin>/invite?token={token}`. */
        url: z.string().optional(),
      }),
    ])
    .default({}),
  /** `false` turns the reset off: both reset routes answer 404 `auth.password-reset.off`, and auth needs no mail for it. */
  passwordReset: z
    .union([
      z.literal(false),
      z.strictObject({
        /** The page of the reset link, with `{token}`. Default `<origin>/reset-password?token={token}`. */
        url: z.string().optional(),
        /** Reset requests per email address. */
        perEmail: z.string().default('3/15m'),
      }),
    ])
    .default({ perEmail: '3/15m' }),
  limits: z
    .strictObject({
      /**
       * True: a sign-in attempt is refused with 503 `auth.rate.unavailable` while the rate store
       * (the `ratelimit` store, else the cache) is down. False lets the attempt pass.
       */
      failClosed: z.boolean().default(false),
    })
    .default({ failClosed: false }),
  impersonation: z
    .strictObject({
      /** 30 minutes. */
      idleMs: ms.default(30 * 60_000),
      /** 8 hours. */
      absoluteMs: ms.default(8 * 3_600_000),
    })
    .default({ idleMs: 30 * 60_000, absoluteMs: 8 * 3_600_000 }),
  totp: z
    .strictObject({
      /** The issuer that an authenticator app shows. */
      issuer: z.string().min(1).default('Launchwright'),
      /** How long a trusted browser skips the second factor. 30 days. */
      trustMs: ms.default(30 * 86_400_000),
      /** How long the second-factor step of one sign-in stays open. 5 minutes. */
      challengeMs: ms.default(5 * 60_000),
      /**
       * The role slugs whose holders must have the second factor on. A holder without it signs in,
       * and every route but the TOTP enrollment answers 403 `auth.totp.required`.
       */
      requiredFor: z.array(z.string().min(1)).default([]),
    })
    .default({ issuer: 'Launchwright', trustMs: 30 * 86_400_000, challengeMs: 5 * 60_000, requiredFor: [] }),
  /** A verified email of a new identity joins the user with that email. False: 409 `auth.email.taken`. */
  mergeVerifiedEmail: z.boolean().default(true),
  /** False: a sign-in of an unknown person gives 403 `auth.signup.closed`. */
  signUp: z.boolean().default(true),
  /** The origin of the links in emails, for example `https://app.example.com`. Default: the request origin. */
  baseUrl: z.string().url().optional(),
  /** A header of a trusted proxy that holds the country code, for example `cf-ipcountry`. */
  countryHeader: z.string().optional(),
  /** The life of the signed OIDC state cookie, from the start route to the callback. */
  oidcCookieSeconds: z.number().int().positive().default(OIDC_COOKIE_SECONDS),
  /** The life of the CSRF cookie of the magic-link confirm page. */
  linkCsrfSeconds: z.number().int().positive().default(LINK_CSRF_SECONDS),
  /** Where the browser goes after a sign-in from a link or an OIDC callback, and for the second factor. */
  redirects: z
    .strictObject({ afterSignIn: z.string().default('/'), secondFactor: z.string().default('/?auth=totp') })
    .default({ afterSignIn: '/', secondFactor: '/?auth=totp' }),
  /** Mail templates of `mail` for the two messages. Without one, a built-in plain message goes out. */
  mail: z
    .strictObject({
      magicLinkTemplate: z.string().optional(),
      emailOtpTemplate: z.string().optional(),
      /** Vars `code`, `url`, `minutes`: the message of `email-otp` with `link`. */
      emailCodeLinkTemplate: z.string().optional(),
      /** Vars `url`, `minutes`. */
      passwordResetTemplate: z.string().optional(),
      /** Var `url`. */
      inviteTemplate: z.string().optional(),
    })
    .default({}),
  /** Moves the prefix. By route id, turns off a route, replaces its handler and sets its limits. */
  routes: z
    .strictObject({
      prefix: z.string().optional(),
      disable: z.array(z.string()).default([]),
      replace: z.record(z.string(), handler).default({}),
      options: z.record(z.string(), routeLimitsConfig).default({}),
    })
    .default({ disable: [], replace: {}, options: {} }),
}).superRefine((cfg, ctx) => {
  // Without it the link takes the origin of the request, so a forged Host header could send the token of a real mail elsewhere.
  if (cfg.methods.drivers['email-otp']?.link === true && cfg.baseUrl === undefined) {
    ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: 'must be set when methods.drivers.email-otp.link is true' });
  }
});
export type AuthConfig = z.infer<typeof authConfig>;

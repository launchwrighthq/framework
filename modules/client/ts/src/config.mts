import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { z } from '@launchwrighthq/kernel/zod-mode';
import { CONTINUATION_ROUTE_MAX } from './services/deep-links.mts';
import { PUSH_COOLOFF_MS } from './services/push-ask.mts';
import { STALE_SETTLED_MS } from './services/stale-bundle.mts';

/** The `auth` route that takes Telegram `initData` (route id `telegram.initdata`). */
export const TELEGRAM_AUTH_PATH = '/auth/telegram/initdata';
/** The query parameter that carries a session carry-over token into an installed PWA. */
export const CLAIM_PARAM = 'lw_claim';

const path = z.string().regex(/^\/[^\s?#]*$/, 'must be a path that starts with "/", with no query and no fragment');

const RELEASE_REFUSED = 'is removed: the release id comes from config section stamp (LW_RELEASE), and the http module sends x-lw-release';

/**
 * Config section `client`. The server reads it; the page renderer puts the public part into each
 * page, so client code reads the same values.
 */
export const clientConfig = z
  .strictObject({
    /** Refused: the release id comes from config section `stamp`. */
    release: z.never({ error: RELEASE_REFUSED }).optional(),
    telegram: z
      .strictObject({
        /** The route that exchanges `initData` for a session cookie. */
        authPath: path.default(TELEGRAM_AUTH_PATH),
      })
      .strict()
      .default({ authPath: TELEGRAM_AUTH_PATH }),
    push: z
      .strictObject({
        /** The `notify` route that stores a Web Push subscription. */
        subscribePath: path.optional(),
        /** The VAPID public key, base64url. It is public: the browser needs it to subscribe. */
        vapidPublicKey: z
          .string()
          .regex(/^[A-Za-z0-9_-]+$/, 'must be base64url')
          .optional(),
        /** The cool-off of the push ask after a "not now", in milliseconds. */
        cooloffMs: z.number().int().positive().default(PUSH_COOLOFF_MS),
      })
      .strict()
      .prefault({}),
    staleBundle: z
      .strictObject({
        /** How long a new document runs before its stale-bundle reload counts as done, in milliseconds. */
        settledMs: z.number().int().positive().default(STALE_SETTLED_MS),
      })
      .prefault({}),
    deepLinks: z
      .strictObject({
        /** The longest route of a continuation. */
        routeMax: z.number().int().positive().default(CONTINUATION_ROUTE_MAX),
      })
      .prefault({}),

    pwa: z
      .strictObject({
        /** The route that spends a session carry-over token. */
        claimPath: path.optional(),
        /** The query parameter of the token in the manifest `start_url`. */
        claimParam: z
          .string()
          .regex(/^[a-z0-9_]+$/, 'must be lower case letters, digits or "_"')
          .default(CLAIM_PARAM),
      })
      .strict()
      .default({ claimParam: CLAIM_PARAM }),
    ssr: z
      .object({
        /** A web app with SSR on and no server bundle: `fail` stops the boot, `skip` logs and serves no pages of it. */
        missingBundle: z.enum(['fail', 'skip']).default('fail'),
        /** False leaves the Telegram SDK script out of a Mini App document. */
        miniSdk: z.boolean().default(true),
      })
      .strict()
      .default({ missingBundle: 'fail', miniSdk: true }),
  })
  .strict();
export type ClientConfig = z.infer<typeof clientConfig>;

/** The public client settings that each rendered page carries. No value here is a secret. */
export interface ClientSettings {
  /** The release id of the server stamp. The release watch compares it with the bundle release. */
  release?: string;
  telegramAuthPath: string;
  pushSubscribePath?: string;
  vapidPublicKey?: string;
  claimPath?: string;
  claimParam: string;
  /** The cool-off of the push ask (`client.push.cooloffMs`). */
  pushCooloffMs: number;
  /** The longest route of a continuation (`client.deepLinks.routeMax`). */
  continuationRouteMax: number;
  /** The settle time of the stale-bundle reload (`client.staleBundle.settledMs`). */
  staleSettledMs: number;
  /** The public settings that other modules add through `CLIENT_SETTINGS_PARTS`, by part name. */
  parts?: Readonly<Record<string, unknown>>;
}

/** One public settings part of another module, such as `ga4` of `analytics`. Its value is JSON. */
export interface ClientSettingsPart {
  name: string;
  value: unknown;
}

const PART_NAME = /^[a-z][a-zA-Z0-9]*$/;

/** The settings with each part under `parts`. Throws `client.settings.part` for a bad or repeated part name. */
export function withSettingsParts(settings: ClientSettings, parts: readonly ClientSettingsPart[]): ClientSettings {
  if (parts.length === 0) return settings;
  const out: Record<string, unknown> = {};
  for (const part of parts) {
    if (!PART_NAME.test(part.name) || Object.hasOwn(out, part.name)) {
      const reason = Object.hasOwn(out, part.name) ? 'is added twice' : 'must be a lower camel case name';
      throw new LaunchwrightError('client.settings.part', `Client settings part "${part.name}" ${reason}`, { context: { name: part.name } });
    }
    out[part.name] = part.value;
  }
  return { ...settings, parts: out };
}

/** The client settings of a config section and the release id of the server stamp. */
export function settingsOf(cfg: ClientConfig, release: string): ClientSettings {
  return {
    release,
    telegramAuthPath: cfg.telegram.authPath,
    ...(cfg.push.subscribePath !== undefined ? { pushSubscribePath: cfg.push.subscribePath } : {}),
    ...(cfg.push.vapidPublicKey !== undefined ? { vapidPublicKey: cfg.push.vapidPublicKey } : {}),
    ...(cfg.pwa.claimPath !== undefined ? { claimPath: cfg.pwa.claimPath } : {}),
    claimParam: cfg.pwa.claimParam,
    pushCooloffMs: cfg.push.cooloffMs,
    continuationRouteMax: cfg.deepLinks.routeMax,
    staleSettledMs: cfg.staleBundle.settledMs,
  };
}

import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { verifyInitData as checkInitData, verifyInitDataSignature as checkInitDataSignature, type InitDataCheck } from '@launchwrighthq/kernel/crypto';
import { invalidCredentials, parseInput, unsupported } from '../../services/errors.mts';
import type { InitDataBotRegistry } from '../../services/init-data-bots.mts';
import { type TelegramMiniAppPeer, telegramMiniAppPeer } from '../../services/peers.mts';
import { rateSpec } from '../../services/rate.mts';
import { type AuthMethod, METHOD_SPEC_VERSION, type MethodContext, type StartResult, type VerifiedIdentity } from './contract.mts';

/**
 * Config of the `telegram-initdata` method. Instead of `botToken`, the driver entry may name a bot
 * of config `telegram.bots` with `bot`; the method manager then reads its token.
 */
export const telegramInitDataConfig = z.strictObject({
  /** The token of the bot that opens the Mini App. */
  botToken: z.string().regex(/^\d+:[A-Za-z0-9_-]{20,}$/, 'must be a bot token "<id>:<secret>"'),
  /** The oldest `auth_date` that passes. 24 hours. */
  maxAgeSeconds: z.number().int().positive().default(86_400),
  /** How far `auth_date` can be in the future, for clock skew. */
  futureSkewSeconds: z.number().int().nonnegative().default(60),
  /** Sign-in attempts per client address. */
  perIp: rateSpec.default('60/min'),
  /**
   * Telegram's Ed25519 public key for the Mini App of a bot other than the brand bot: `production`,
   * `test` (the test environment of Telegram) or the key as 64 hex digits.
   */
  signatureKey: z.union([z.enum(['production', 'test']), z.string().regex(/^[0-9a-f]{64}$/i, 'must be 32 bytes as hex')]).default('production'),
});
export type TelegramInitDataConfig = z.infer<typeof telegramInitDataConfig>;

/** The user of a checked `initData`. */
export interface InitDataUser {
  id: number;
  firstName: string;
  lastName: string;
  username: string;
  languageCode: string;
  isPremium: boolean;
}

/** A checked `initData`. */
export interface VerifiedInitData {
  user: InitDataUser;
  authDate: number;
  startParam: string;
}

/**
 * Checks a raw Mini App `initData` string through the kernel check (Telegram's "Validating data
 * received via the Mini App"). The hash must match, `auth_date` must be at most `maxAgeSeconds` old
 * and at most `futureSkewSeconds` ahead, and `user.id` must be a positive integer. Any failure
 * throws 401 `auth.credentials.invalid`; the reason goes only into the error cause.
 */
export function verifyInitData(raw: string, cfg: Pick<TelegramInitDataConfig, 'botToken' | 'maxAgeSeconds' | 'futureSkewSeconds'>, nowSeconds: number): VerifiedInitData {
  let checked: InitDataCheck;
  try {
    checked = checkInitData(raw, cfg.botToken, { nowMs: nowSeconds * 1000, maxAgeSec: cfg.maxAgeSeconds, futureSkewSec: cfg.futureSkewSeconds });
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code.startsWith('kernel.initdata.')) throw invalidCredentials(cause);
    throw cause;
  }
  return { user: parseUser(checked.fields.user ?? null), authDate: checked.authDate, startParam: checked.fields.start_param ?? '' };
}

/**
 * Checks the `initData` of the Mini App of bot `botId` by Telegram's Ed25519 signature through the
 * kernel, with no bot token. The `auth_date` window and the errors are those of `verifyInitData`.
 */
export function verifySignedInitData(
  raw: string,
  botId: number,
  cfg: Pick<TelegramInitDataConfig, 'signatureKey' | 'maxAgeSeconds' | 'futureSkewSeconds'>,
  nowSeconds: number,
): VerifiedInitData {
  let checked: InitDataCheck;
  try {
    checked = checkInitDataSignature(raw, botId, {
      nowMs: nowSeconds * 1000,
      maxAgeSec: cfg.maxAgeSeconds,
      futureSkewSec: cfg.futureSkewSeconds,
      publicKey: cfg.signatureKey,
    });
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code.startsWith('kernel.initdata.')) throw invalidCredentials(cause);
    throw cause;
  }
  return { user: parseUser(checked.fields.user ?? null), authDate: checked.authDate, startParam: checked.fields.start_param ?? '' };
}

function parseUser(raw: string | null): InitDataUser {
  if (raw === null) throw invalidCredentials(new Error('initData has no user'));
  let u: Record<string, unknown>;
  try {
    u = JSON.parse(raw) as Record<string, unknown>;
  } catch (cause) {
    throw invalidCredentials(cause);
  }
  const id = u?.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw invalidCredentials(new Error('initData user has no id'));
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  return { id, firstName: str(u.first_name), lastName: str(u.last_name), username: str(u.username), languageCode: str(u.language_code), isPremium: u.is_premium === true };
}

/** The `initData` check of `@launchwrighthq/telegram/miniapp`: only the member that auth calls. */
export type TelegramMiniApp = TelegramMiniAppPeer;

/**
 * `@launchwrighthq/telegram/miniapp`, or undefined when the `telegram` package is not installed.
 * @deprecated The method checks `initData` through the kernel and does not load `telegram`.
 */
export function telegramMiniApp(): Promise<TelegramMiniApp | undefined> {
  return telegramMiniAppPeer();
}

/**
 * `verifyInitData` of `telegram`, with the config and the answer of this method. A failure throws 401 `auth.credentials.invalid`.
 * @deprecated Use `verifyInitData` of this module. Both check through the kernel.
 */
export function verifyWithTelegram(
  tg: TelegramMiniApp,
  raw: string,
  cfg: Pick<TelegramInitDataConfig, 'botToken' | 'maxAgeSeconds' | 'futureSkewSeconds'>,
  nowSeconds: number,
): VerifiedInitData {
  let data: ReturnType<TelegramMiniApp['verifyInitData']>;
  try {
    data = tg.verifyInitData(raw, cfg.botToken, { maxAgeSec: cfg.maxAgeSeconds, futureSkewSec: cfg.futureSkewSeconds, now: nowSeconds });
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code.startsWith('telegram.initdata.')) throw invalidCredentials(cause);
    throw cause;
  }
  const u = data.user;
  return {
    user: { id: u.id, firstName: u.firstName, lastName: u.lastName, username: u.username, languageCode: u.languageCode, isPremium: u.isPremium === true },
    authDate: data.authDate,
    startParam: data.startParam,
  };
}

/** A bot id: a positive safe integer, as a number or as decimal digits. */
export const initDataBotId = z
  .union([z.number(), z.string().regex(/^[1-9][0-9]{0,15}$/).transform(Number)])
  .refine((n) => Number.isSafeInteger(n) && n > 0, 'must be a bot id');

const input = z.object({ initData: z.string().min(1).max(8192), bot: initDataBotId.optional() });

/** The deps of the method: the bot resolvers of the app, read on each call. */
export interface TelegramInitDataDeps {
  bots?: () => InitDataBotRegistry | undefined;
}

/** What `check` needs besides `initData`: the tenant of the request, the bot of the launch and now. */
export interface InitDataCheckInput {
  tenantId: string;
  /** The bot that opened the Mini App. Undefined or the brand bot id: the HMAC form. */
  bot?: number | undefined;
  now: Date;
}

/**
 * Sign-in from a Telegram Mini App: the app posts `initData`, and the route sets the
 * session cookie. The identity is `telegram` / the Telegram user id, the same subject as
 * `telegram-oidc`, so both methods find one user. The facts are `botId`, `isPremium`, and
 * `startParam` and `username` when the launch has them.
 */
export class TelegramInitDataMethod extends BaseDriver implements AuthMethod {
  readonly provider = 'telegram';
  readonly config: TelegramInitDataConfig;

  constructor(
    cfg: Record<string, unknown> = {},
    private readonly deps: TelegramInitDataDeps = {},
  ) {
    super('telegram-initdata', METHOD_SPEC_VERSION, []);
    this.config = telegramInitDataConfig.parse(cfg);
  }

  /** The id of the brand bot: the digits before the colon of `botToken`. */
  get brandBotId(): number {
    return Number(this.config.botToken.slice(0, this.config.botToken.indexOf(':')));
  }

  /**
   * Checks `initData` and gives its fields. Without `bot`, or with the brand bot id, the HMAC form
   * under `botToken` runs. Another bot passes only when a resolver of `INIT_DATA_BOTS` allows it for
   * the tenant, and then by Telegram's signature. Any failure throws 401 `auth.credentials.invalid`.
   */
  async check(raw: string, at: InitDataCheckInput): Promise<VerifiedInitData> {
    const now = Math.floor(at.now.getTime() / 1000);
    if (at.bot === undefined || at.bot === this.brandBotId) return verifyInitData(raw, this.config, now);
    const bots = this.deps.bots?.();
    if (bots === undefined || !(await bots.allows(at.tenantId, at.bot))) {
      throw invalidCredentials(new LaunchwrightError('auth.initdata.bot', `Bot ${at.bot} opens no Mini App of this tenant.`, { context: { bot: at.bot } }));
    }
    return verifySignedInitData(raw, at.bot, this.config, now);
  }

  start(): Promise<StartResult> {
    return Promise.reject(unsupported(this.name, 'start'));
  }

  /**
   * The `start_param` of a raw `initData` after the same check as `verify`, or '' when the launch
   * had none. The visitor touch of a Mini App stores it. A bad `initData` throws 401
   * `auth.credentials.invalid`.
   */
  startParamOf(raw: string, now: Date): string {
    return verifyInitData(raw, this.config, Math.floor(now.getTime() / 1000)).startParam;
  }

  async verify(raw: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    const { initData, bot } = parseInput(input, raw);
    if (ctx.ip !== undefined) await ctx.limit('telegram-initdata.ip', this.config.perIp, ctx.ip);
    const data = await this.check(initData, { tenantId: ctx.tenantId, bot, now: ctx.now() });
    const name = [data.user.firstName, data.user.lastName].filter((s) => s !== '').join(' ') || data.user.username;
    return {
      provider: 'telegram',
      subject: String(data.user.id),
      ...(name !== '' ? { displayName: name } : {}),
      ...(data.user.languageCode !== '' ? { locale: data.user.languageCode } : {}),
      facts: {
        botId: bot ?? this.brandBotId,
        isPremium: data.user.isPremium,
        ...(data.startParam !== '' ? { startParam: data.startParam } : {}),
        ...(data.user.username !== '' ? { username: data.user.username } : {}),
      },
      ...(data.startParam !== '' ? { startParam: data.startParam } : {}),
    };
  }
}

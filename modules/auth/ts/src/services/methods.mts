import { CONFIG, type Container, type DriverFactory, LaunchwrightError, LOGGER, Manager } from '@launchwrighthq/kernel';
import type { AuthMethod } from '../drivers/method/contract.mts';
import { AppleMethod } from '../drivers/method/apple.mts';
import { DeviceMethod } from '../drivers/method/device.mts';
import { EmailOtpMethod } from '../drivers/method/email-otp.mts';
import { FakeMethod } from '../drivers/method/fake.mts';
import { GoogleMethod } from '../drivers/method/google.mts';
import { MagicLinkMethod } from '../drivers/method/magic-link.mts';
import { PasswordMethod } from '../drivers/method/password.mts';
import { TelegramInitDataMethod } from '../drivers/method/telegram-initdata.mts';
import { TelegramOidcMethod } from '../drivers/method/telegram-oidc.mts';
import { INIT_DATA_BOTS } from '../tokens.mts';
import { authError } from './errors.mts';
import type { OidcDeps } from './oidc.mts';

/** The deps of an OIDC method: the app logger, so a denied credential is logged with its cause. */
function oidcDeps(c: Container): OidcDeps {
  return c.has(LOGGER) ? { logger: c.get(LOGGER) } : {};
}

/**
 * The config of `telegram-initdata` with `botToken` from the bot of config `telegram.bots` that
 * `bot` names. The token then follows the `telegram` section, as the QA world rewrites it.
 * Throws `auth.telegram.bot` for a bot that the section does not hold.
 */
export function initDataConfig(cfg: Record<string, unknown>, c: Container): Record<string, unknown> {
  const { bot, ...rest } = cfg;
  if (bot === undefined) return cfg;
  const key = 'auth.methods.drivers.telegram-initdata.bot';
  if (rest.botToken !== undefined) throw new LaunchwrightError('auth.telegram.bot', `Set ${key} or botToken, not both.`, { context: { key } });
  const bots = c.has(CONFIG) ? (c.get(CONFIG).section<{ bots?: Record<string, { token?: unknown }> } | undefined>('telegram')?.bots ?? {}) : {};
  const token = typeof bot === 'string' ? bots[bot]?.token : undefined;
  if (typeof token !== 'string') {
    throw new LaunchwrightError('auth.telegram.bot', `${key} names bot "${String(bot)}", and config telegram.bots has no token for it. Bots: ${Object.keys(bots).join(', ') || 'none'}.`, {
      context: { key, bot: String(bot) },
    });
  }
  return { ...rest, botToken: token };
}

/**
 * The sign-in methods of config `auth.methods`. A method is on when it is in `drivers` or is the
 * `default`. A project adds a method with `extend(name, factory)` and an entry in `drivers`.
 * A missing driver key fails boot with the key `auth.methods.drivers.<name>.<key>`.
 */
export class AuthMethodManager extends Manager<AuthMethod> {
  protected readonly kind = 'auth.methods';
  protected readonly drivers: Record<string, DriverFactory<AuthMethod>> = {
    'magic-link': (cfg) => new MagicLinkMethod(cfg),
    'email-otp': (cfg) => new EmailOtpMethod(cfg),
    password: (cfg) => new PasswordMethod(cfg),
    'telegram-initdata': (cfg, c) => new TelegramInitDataMethod(initDataConfig(cfg, c), { bots: () => (c.has(INIT_DATA_BOTS) ? c.get(INIT_DATA_BOTS) : undefined) }),
    'telegram-oidc': (cfg, c) => new TelegramOidcMethod(cfg, oidcDeps(c)),
    google: (cfg, c) => new GoogleMethod(cfg, oidcDeps(c)),
    apple: (cfg, c) => new AppleMethod(cfg, oidcDeps(c)),
    device: (cfg) => new DeviceMethod(cfg),
    fake: (cfg) => new FakeMethod(cfg),
  };

  /** True when the project turned the method on. */
  enabled(name: string): boolean {
    return name === this.config.default || Object.hasOwn(this.config.drivers ?? {}, name);
  }

  /** The method, or 404 `auth.method.off` when the project did not turn it on. */
  method(name: string): AuthMethod {
    if (!this.enabled(name)) throw authError(404, 'auth.method.off', `Sign-in method "${name}" is not on`);
    return this.driver(name);
  }

  /** The method that spends the link of an email: `magic-link`, or `email-otp` with `link` when `magic-link` is off. */
  linkMethod(): string {
    if (this.enabled('magic-link') || !this.enabled('email-otp')) return 'magic-link';
    const otp = this.driver('email-otp');
    return otp instanceof EmailOtpMethod && otp.config.link ? 'email-otp' : 'magic-link';
  }
}

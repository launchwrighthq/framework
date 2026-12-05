// The boot rule `auth.mail`: auth needs the `mail` module only for its mail
// features, so an app without `MAIL` must turn each of them off.
import { BootError } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';

const MAIL_METHODS = ['magic-link', 'email-otp'];

/**
 * The config key of the first mail feature that `cfg` turns on, or undefined: a mail method as
 * `methods.default` or in `methods.drivers`, `passwordReset` while the `password` method is on,
 * then `invites`.
 */
export function firstMailFeature(cfg: Pick<AuthConfig, 'methods' | 'passwordReset' | 'invites'>): string | undefined {
  const { methods } = cfg;
  if (MAIL_METHODS.includes(methods.default)) return 'auth.methods.default';
  const driver = Object.keys(methods.drivers).find((name) => MAIL_METHODS.includes(name));
  if (driver !== undefined) return `auth.methods.drivers.${driver}`;
  const password = methods.default === 'password' || Object.hasOwn(methods.drivers, 'password');
  if (password && cfg.passwordReset !== false) return 'auth.passwordReset';
  if (cfg.invites !== false) return 'auth.invites';
  return undefined;
}

/** Throws `auth.mail.missing` with the key of the first mail feature of an app without the `mail` module. */
export function assertMailFeaturesOff(cfg: Pick<AuthConfig, 'methods' | 'passwordReset' | 'invites'>, envFile: string): void {
  const key = firstMailFeature(cfg);
  if (key === undefined) return;
  throw new BootError(
    'auth.mail.missing',
    `Boot failed in module "auth": key "${key}" turns on a mail feature, and the app has no mail module. Add "mail" to the modules of the app, or set the feature off. Check ${envFile}.`,
    { context: { module: 'auth', key, envFile } },
  );
}

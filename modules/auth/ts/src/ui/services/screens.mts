// The logic that the Solid and the React screens share: code digits, error texts, the sign-in mode
// and the other methods. It has no UI library import.
import { type AuthOptions, AuthUiError, type DeviceRow, type PlaceView, type SessionRow, type SignInResult } from './client.mts';
import type { AuthMessageValues, AuthTranslate } from './messages.mts';

/** The digits of a sign-in or TOTP code. */
export const CODE_LENGTH = 6;

/** The digits of `text`, for example of a pasted `123 456`. */
export function digitsOf(text: string): string {
  return text.replace(/\D+/g, '');
}

/**
 * Puts the digits of `text` into the code from position `index` on, as a paste or a keystroke
 * does. Gives the new digits and the input to focus: the one after the last digit put, or the last.
 */
export function placeDigits(current: readonly string[], index: number, text: string): { digits: string[]; focus: number } {
  const digits = Array.from({ length: CODE_LENGTH }, (_, i) => current[i] ?? '');
  const add = digitsOf(text);
  const start = add.length >= CODE_LENGTH ? 0 : index;
  let at = start;
  for (const d of add) {
    if (at >= CODE_LENGTH) break;
    digits[at] = d;
    at += 1;
  }
  return { digits, focus: Math.min(at, CODE_LENGTH - 1) };
}

/** An empty code. */
export function emptyCode(): string[] {
  return Array.from({ length: CODE_LENGTH }, () => '');
}

/** The secret in groups of `size` characters, for reading it aloud or typing it. */
export function secretGroups(secret: string, size = 4): string[] {
  const out: string[] = [];
  for (let i = 0; i < secret.length; i += size) out.push(secret.slice(i, i + size));
  return out;
}

/** How the email step signs in: a link, a code, or neither method is on. */
export type SignInMode = 'link' | 'code' | 'none';

/** The mode of the email step: the default method when it is one of the two, else the one that is on. */
export function signInMode(options: AuthOptions): SignInMode {
  if (options.default === 'email-otp') return 'code';
  if (options.default === 'magic-link') return 'link';
  if (options.methods.includes('email-otp')) return 'code';
  if (options.methods.includes('magic-link')) return 'link';
  return 'none';
}

/** A sign-in method besides the email step that a web page can show. `telegram-initdata` runs only in the Mini App. */
export type OtherMethod = 'password' | 'google' | 'telegram-oidc';

export function otherMethods(options: AuthOptions): OtherMethod[] {
  return (['password', 'google', 'telegram-oidc'] as const).filter((m) => options.methods.includes(m) && options.idTokenOnly?.includes(m) !== true);
}

/** A message key with its values. */
export interface ErrorText {
  key: string;
  values?: AuthMessageValues;
}

const CODE_KEYS: Record<string, string> = {
  'auth.code.locked': 'auth.code.locked',
  'auth.code.expired': 'auth.code.expired',
  'auth.link.used': 'auth.link.used',
  'auth.link.expired': 'auth.link.expired',
  'auth.link.invalid': 'auth.link.invalid',
  'auth.csrf.invalid': 'auth.link.csrf',
  'auth.totp.invalid': 'auth.errors.codeInvalid',
  'auth.challenge.invalid': 'auth.totpChallenge.expired',
  'auth.totp.enrolled': 'auth.totpSetup.enabled',
  'auth.totp.state': 'auth.recovery.off',
  'auth.user.blocked': 'auth.errors.blocked',
  'auth.signup.closed': 'auth.errors.signupClosed',
  'auth.unauthenticated': 'auth.errors.signedOut',
  'auth.method.off': 'auth.errors.methodOff',
  'auth.credentials.invalid': 'auth.errors.credentials',
  'auth.input.invalid': 'auth.errors.input',
  'auth.identity.last': 'auth.identities.last',
  'auth.step-up.invalid': 'auth.errors.codeInvalid',
  'auth.link-token.invalid': 'auth.linkConfirm.invalid',
  'auth.join.refused': 'auth.linkConfirm.refused',
  'auth.reset.invalid': 'auth.reset.invalid',
  'auth.password.length': 'auth.reset.length',
  'auth.invite.invalid': 'auth.invite.invalid',
  'auth.invite.email': 'auth.invite.email',
};

/**
 * The message of a failed call. `overrides` maps an error code to another key, for example
 * `auth.credentials.invalid` to the code error on the code screen. An error that is not an
 * `AuthUiError` gives the unknown error; the screen throws it on after it shows the text.
 */
export function errorText(err: unknown, overrides: Record<string, string> = {}): ErrorText {
  if (!(err instanceof AuthUiError)) return { key: 'auth.errors.unknown' };
  const own = overrides[err.code] ?? CODE_KEYS[err.code];
  if (own !== undefined) return { key: own };
  if (err.kind === 'rate_limited') return { key: 'auth.errors.rateLimited', values: { seconds: err.retryAfter ?? 0 } };
  if (err.kind === 'network') return { key: 'auth.errors.network' };
  if (err.kind === 'server') return { key: 'auth.errors.server' };
  return { key: 'auth.errors.unknown' };
}

/** The text of an `ErrorText`. */
export function say(t: AuthTranslate, text: ErrorText): string {
  return t(text.key, text.values);
}

/** True for a failure that the screen cannot explain: it shows the unknown error, then throws it on. */
export function unexpected(err: unknown): boolean {
  return !(err instanceof AuthUiError);
}

/** The label of a session: the device, else the user agent, else "unknown device". */
export function deviceLabel(row: SessionRow, t: AuthTranslate): string {
  return row.place.device ?? row.place.userAgent ?? t('auth.sessions.unknownDevice');
}

/** The place line of a session or a device: address, city and country, when known, with commas. */
export function placeLine(row: SessionRow | { place: PlaceView }): string {
  const p = row.place;
  return [p.ip, p.city, p.country].filter((part): part is string => part !== undefined && part !== '').join(', ');
}

/**
 * A date and time in the user's time zone, with the zone name, for example
 * `13 Nov 2026, 10:00 (Europe/Berlin)`. An unknown zone falls back to UTC.
 */
export function formatWhen(iso: string, timezone: string | undefined, locale = 'en'): string {
  const zone = timezone !== undefined && validZone(timezone) ? timezone : 'UTC';
  const text = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(iso));
  return `${text} (${zone})`;
}

function validZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch (err) {
    if (err instanceof RangeError) return false;
    throw err;
  }
}

/** The time zone of a session: of its last place, else of its first place. */
export function sessionZone(row: SessionRow): string | undefined {
  return row.lastPlace?.timezone ?? row.place.timezone;
}

/** The title of a device: the user's label, else `Browser on OS`, else the unknown device text. */
export function deviceTitle(device: DeviceRow, t: AuthTranslate): string {
  if (device.name !== null && device.name !== '') return device.name;
  if (device.browser !== null && device.os !== null) return `${device.browser} on ${device.os}`;
  return device.browser ?? device.os ?? t('auth.sessions.unknownDevice');
}

/** The catalog key of an activity kind. An unknown kind gives the generic text. */
export function activityKey(kind: string): string {
  const known: Record<string, string> = {
    'sign-in': 'auth.activity.signIn',
    'sign-in.failed': 'auth.activity.signInFailed',
    locked: 'auth.activity.locked',
    'session.ended': 'auth.activity.sessionEnded',
    'device.new': 'auth.activity.deviceNew',
    'identity.linked': 'auth.activity.identityLinked',
    'identity.unlinked': 'auth.activity.identityUnlinked',
    merged: 'auth.activity.merged',
    'totp.on': 'auth.activity.totpOn',
    'totp.off': 'auth.activity.totpOff',
    'recovery.used': 'auth.activity.recoveryUsed',
    'password.changed': 'auth.activity.passwordChanged',
  };
  return known[kind] ?? 'auth.activity.other';
}

/** The text file of the recovery codes for the download button. */
export function recoveryFile(codes: readonly string[]): string {
  return `${codes.join('\n')}\n`;
}

/** Where a result goes when the page gives no handler: `next` of the route, else the redirect of the options, else `/`. */
export function nextUrl(result: SignInResult, options?: AuthOptions): string {
  if (result.next !== undefined) return result.next;
  if (result.kind === 'second-factor') return options?.redirects.secondFactor ?? '/?auth=totp';
  return options?.redirects.afterSignIn ?? '/';
}

/** Goes to `url` in the browser. The screens call it when the page gives no handler. */
export function navigate(url: string): void {
  if (typeof window !== 'undefined') window.location.assign(url);
}

/** Offers `text` as a file download. */
export function download(name: string, text: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Copies `text` to the clipboard. Gives false when the browser has no clipboard API or refuses. */
export async function copyText(text: string): Promise<boolean> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (clipboard === undefined) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch (err) {
    if (err instanceof DOMException) return false;
    throw err;
  }
}

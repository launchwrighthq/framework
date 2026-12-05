// The rules of the console sign-in route: its link with the page to come back to, the check of
// that page, the English labels and the label of a refused sign-in.
import { ConsoleApiError, errorText } from './client.mts';
import { format, type Translate } from './i18n.mts';

/** The path of the sign-in route when `ConsoleApp` gets no other one. */
export const SIGN_IN_PATH = '/sign-in';

/** The English labels of the sign-in route. A project `translate` that knows a key wins. */
export const SIGN_IN_EN: Readonly<Record<string, string>> = {
  'console.signIn.open': 'Sign in',
  'console.signIn.title': 'Sign in to the console',
  'console.signIn.lead': 'Use the email and the password of your operator account.',
  'console.signIn.totpHeading': 'Two-step check',
  'console.signIn.email': 'Email',
  'console.signIn.emailOrName': 'Email or user name',
  'console.signIn.password': 'Password',
  'console.signIn.submit': 'Sign in',
  'console.signIn.totpTitle': 'Enter the code of your authenticator app',
  'console.signIn.code': 'Code',
  'console.signIn.recoveryCode': 'Recovery code',
  'console.signIn.useRecovery': 'Use a recovery code',
  'console.signIn.useCode': 'Use a code of the app',
  'console.signIn.confirm': 'Confirm',
  'console.signIn.restart': 'Start again',
  'console.signIn.methodOff': 'Password sign-in is off. Ask an owner to turn on the password method of auth.',
  'console.signIn.error.credentials': 'The email or the password is wrong.',
  'console.signIn.error.credentialsName': 'The email, the user name or the password is wrong.',
  'console.signIn.error.name': 'A user name has letters, digits, dots, dashes and underscores.',
  'console.signIn.error.code': 'The code is not valid. Try again.',
  'console.signIn.error.expired': 'The second step expired. Sign in again.',
  'console.signIn.error.blocked': 'This account is blocked.',
  'console.signIn.error.rate': 'Too many tries. Wait a minute and try again.',
  'console.signIn.error.failed': 'The sign-in failed: {message}',
};

/** The console `translate`, with the sign-in labels as the fallback of a key it does not know. */
export function signInText(t: Translate): Translate {
  return (key, vars) => {
    const own = t(key, vars);
    return own !== key ? own : format(SIGN_IN_EN[key] ?? key, vars);
  };
}

/** The link to the sign-in route that comes back to `from` (a path with an optional search). */
export function signInHref(path: string, from: string): string {
  return from === '/' || from === '' ? path : `${path}?next=${encodeURIComponent(from)}`;
}

/**
 * The page to open after a sign-in: the `next` param of `search` when it is a path of this
 * console, else `/`. A value such as `//host` or `https://host` would leave the console, and a
 * value on the sign-in route would show the form again.
 */
export function nextPath(search: string, path: string): string {
  const next = new URLSearchParams(search).get('next');
  if (next === null || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  const pathname = next.split(/[?#]/, 1)[0];
  return pathname === path ? '/' : next;
}

/** What a refused sign-in call shows, and whether the form goes back to the password step. */
export interface SignInFailure {
  key: string;
  vars?: Record<string, string>;
  restart: boolean;
}

const BY_CODE: Readonly<Record<string, string>> = {
  'auth.credentials.invalid': 'console.signIn.error.credentials',
  'auth.totp.invalid': 'console.signIn.error.code',
  'auth.user.blocked': 'console.signIn.error.blocked',
  'auth.method.off': 'console.signIn.methodOff',
  'auth.rate.limited': 'console.signIn.error.rate',
};

/** The keys that replace `BY_CODE` when `auth` takes a user name (`password.names` of `/auth/options`). */
const BY_CODE_NAMES: Readonly<Record<string, string>> = {
  'auth.credentials.invalid': 'console.signIn.error.credentialsName',
  'auth.input.invalid': 'console.signIn.error.name',
};

export function signInFailure(err: unknown, opts: { names?: boolean } = {}): SignInFailure {
  if (err instanceof ConsoleApiError) {
    if (err.code === 'auth.challenge.invalid') return { key: 'console.signIn.error.expired', restart: true };
    const key = (opts.names === true ? BY_CODE_NAMES[err.code] : undefined) ?? BY_CODE[err.code] ?? (err.status === 429 ? 'console.signIn.error.rate' : undefined);
    if (key !== undefined) return { key, restart: false };
  }
  return { key: 'console.signIn.error.failed', vars: { message: errorText(err) }, restart: false };
}

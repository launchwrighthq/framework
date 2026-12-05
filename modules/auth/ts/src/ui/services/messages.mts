// The English text of the sign-in screens: namespace `auth` of `i18n` (ICU MessageFormat).
// The stub `locales/en/auth.json` holds the same catalog, so `lw i18n translate` can translate it.
import { IntlMessageFormat } from 'intl-messageformat';

/** A nested dictionary of ICU messages, the `Catalog` shape of `i18n`. */
export interface AuthCatalog {
  [key: string]: string | AuthCatalog;
}

/** The values a message reads. */
export type AuthMessageValues = Record<string, string | number | boolean | Date | null | undefined>;

/** A message function bound to one locale: the `t` of `@launchwrighthq/client` pages fits. */
export type AuthTranslate = (key: string, values?: AuthMessageValues) => string;

/** The i18n namespace of the screens. Keys are `auth.<path>`. */
export const AUTH_NAMESPACE = 'auth';

/** The English catalog of namespace `auth`. */
export const AUTH_MESSAGES_EN = {
  common: {
    loading: 'Loading',
    retry: 'Try again',
    cancel: 'Cancel',
    done: 'Done',
    copied: 'Copied',
    resend: 'Send again',
    resendIn: '{seconds, plural, one {Send again in # second} other {Send again in # seconds}}',
  },
  signIn: {
    title: 'Sign in',
    introLink: 'Enter your email address. We send you a link to sign in.',
    introCode: 'Enter your email address. We send you a 6-digit code.',
    email: 'Email address',
    sendLink: 'Send link',
    sendCode: 'Send code',
    linkSent: 'We sent a sign-in link to {email}. Open it on this device to sign in.',
    changeEmail: 'Use another email address',
    other: 'Other ways to sign in',
    password: 'Password',
    withPassword: 'Sign in with a password',
    passwordSubmit: 'Sign in',
    google: 'Continue with Google',
    telegram: 'Continue with Telegram',
    noMethod: 'No sign-in method is on. Contact the support team.',
  },
  code: {
    title: 'Enter the code',
    intro: 'We sent a 6-digit code to {email}.',
    group: '6-digit code',
    digit: 'Digit {index} of 6',
    submit: 'Sign in',
    sent: 'We sent a new code.',
    expired: 'The code has expired. Ask for a new code.',
    locked: 'Too many wrong codes. Ask for a new code.',
    newCode: 'Send a new code',
    back: 'Use another email address',
  },
  link: {
    title: 'Sign in',
    intro: 'Press the button to finish signing in.',
    submit: 'Sign in',
    done: 'You are signed in.',
    used: 'This sign-in link was used already. Ask for a new link.',
    expired: 'This sign-in link has expired. Ask for a new link.',
    invalid: 'This sign-in link is not valid. Ask for a new link.',
    csrf: 'This page has expired. Open the sign-in link again.',
    again: 'Ask for a new link',
  },
  totpSetup: {
    title: 'Set up two-factor authentication',
    scan: 'Scan the QR code with your authenticator app.',
    qr: 'QR code for your authenticator app',
    manual: 'If you cannot scan the code, enter this key in the app:',
    key: 'Setup key',
    copyKey: 'Copy key',
    confirm: 'Enter the 6-digit code that the app shows.',
    submit: 'Turn on',
    enabled: 'Two-factor authentication is on already.',
    done: 'Two-factor authentication is on.',
  },
  totpChallenge: {
    title: 'Two-factor authentication',
    intro: 'Enter the 6-digit code from your authenticator app.',
    trust: '{days, plural, one {Trust this browser for # day} other {Trust this browser for # days}}',
    submit: 'Verify',
    useRecovery: 'Use a recovery code',
    useCode: 'Use the authenticator app',
    recovery: 'Recovery code',
    expired: 'The sign-in step has expired. Sign in again.',
    signInAgain: 'Sign in again',
  },
  recovery: {
    title: 'Recovery codes',
    intro: 'Each code works once. Keep the codes in a safe place. This page shows them only now.',
    list: 'Your recovery codes',
    copy: 'Copy codes',
    download: 'Download',
    saved: 'I saved the codes',
    regenerateIntro: 'If you lost your recovery codes, make new ones. The old codes stop working.',
    regenerate: 'Make new codes',
    confirmTitle: 'Make new recovery codes?',
    confirmIntro: 'Enter a code from your authenticator app. The old recovery codes stop working.',
    confirm: 'Make new codes',
    code: 'Authenticator code',
    off: 'Two-factor authentication is off, so there are no recovery codes.',
  },
  sessions: {
    title: 'Sessions',
    intro: 'The devices that are signed in to your account.',
    current: 'This device',
    unknownDevice: 'Unknown device',
    impersonation: 'Impersonation',
    lastSeen: 'Last active {when}',
    zone: 'Time zone: {zone}',
    revoke: 'Sign out',
    revokeLabel: 'Sign out {device}',
    revoked: 'The session is signed out.',
    revokeOthers: 'Sign out all other sessions',
    confirmTitle: 'Sign out all other sessions?',
    confirmIntro: 'Every other device must sign in again.',
    revokedOthers: '{count, plural, =0 {No other session was signed in.} one {# session is signed out.} other {# sessions are signed out.}}',
    empty: 'No other device is signed in.',
  },
  devices: {
    title: 'Devices',
    intro: 'The devices that used your account, with their sessions.',
    current: 'This device',
    lastSeen: 'Last active {when}',
    sessions: '{count, plural, =0 {Signed out} one {# session} other {# sessions}}',
    timezone: 'Times show in {zone}.',
    rename: 'Rename',
    renameLabel: 'Name of {device}',
    save: 'Save',
    forget: 'Forget',
    forgetLabel: 'Forget {device}',
    forgetTitle: 'Forget this device?',
    forgetIntro: 'The device signs out and must sign in again.',
    forgotten: 'The device is forgotten.',
    endAll: 'Sign out everywhere',
    endAllTitle: 'Sign out on every device?',
    endAllIntro: 'Every device signs out, this one too.',
    other: 'Other sessions',
    zone: 'Time zone: {zone}',
    sessionsOf: 'Sessions of {device}',
    endSession: 'Sign out',
    endSessionLabel: 'Sign out the session of {device}, last active {when}',
    sessionEnded: 'The session is signed out.',
  },
  identities: {
    title: 'Connected accounts',
    intro: 'The ways you sign in to this account.',
    verified: 'Verified',
    remove: 'Remove',
    removeLabel: 'Remove {provider}',
    removed: 'The sign-in method is removed.',
    last: 'This is your only way to sign in. Add another one first.',
    connect: 'Connect {provider}',
    stepUp: 'Enter a code from your authenticator app to continue.',
    stepUpCode: 'Authenticator code',
    stepUpSubmit: 'Continue',
  },
  linkConfirm: {
    title: 'Join accounts',
    merged: 'The account {name} joins this account.',
    switched: 'This app joins the account {name}.',
    signIn: 'The other device signs in to this account.',
    nothing: 'These accounts are joined already.',
    confirm: 'Confirm',
    done: 'The accounts are joined.',
    invalid: 'This link is not valid. Start again.',
    refused: 'These accounts cannot be joined.',
  },
  accounts: {
    title: 'Accounts',
    current: 'Signed in',
    use: 'Switch',
    useLabel: 'Switch to {name}',
  },
  activity: {
    title: 'Security activity',
    intro: 'Sign-ins and changes to the security of your account.',
    empty: 'No activity yet.',
    signIn: 'Signed in',
    signInFailed: 'Failed sign-in',
    locked: 'Too many attempts',
    sessionEnded: 'Signed out',
    deviceNew: 'New device',
    identityLinked: 'Sign-in method added',
    identityUnlinked: 'Sign-in method removed',
    merged: 'Accounts joined',
    totpOn: 'Two-factor authentication on',
    totpOff: 'Two-factor authentication off',
    recoveryUsed: 'Recovery code used',
    passwordChanged: 'Password changed',
    other: 'Other activity',
  },
  reset: {
    title: 'Reset your password',
    intro: 'Enter your email address. We send you a link to set a new password.',
    email: 'Email address',
    send: 'Send link',
    sent: 'If an account has this address, we sent it a link.',
    newTitle: 'Set a new password',
    password: 'New password',
    save: 'Save password',
    done: 'Your password is set. Sign in with it.',
    invalid: 'This link is not valid. Ask for a new one.',
    length: 'The password is too short or too long.',
  },
  invite: {
    title: 'Invitation',
    intro: 'You are invited as {email}.',
    accept: 'Accept',
    done: 'You joined.',
    invalid: 'This invitation is not valid.',
    email: 'Sign in with the invited email address to accept.',
  },
  impersonation: {
    banner: 'You are acting as another user. Every action is recorded with your name.',
    stop: 'Stop',
    stopped: 'The impersonation has ended.',
  },
  errors: {
    network: 'There is no connection. Check your network and try again.',
    server: 'Something went wrong on our side. Try again.',
    rateLimited:
      '{seconds, plural, =0 {Too many attempts. Try again later.} one {Too many attempts. Try again in # second.} other {Too many attempts. Try again in # seconds.}}',
    email: 'Enter a valid email address.',
    input: 'Check the fields and try again.',
    codeInvalid: 'The code is not valid. Try again.',
    credentials: 'The email address or the password is not correct.',
    blocked: 'This account is blocked.',
    signupClosed: 'Sign-up is closed.',
    signedOut: 'You are signed out. Sign in again.',
    methodOff: 'This sign-in method is not on.',
    unknown: 'Something went wrong. Try again.',
  },
} as const satisfies AuthCatalog;

function lookup(catalog: AuthCatalog, path: string): string | undefined {
  let node: string | AuthCatalog | undefined = catalog;
  for (const part of path.split('.')) {
    if (typeof node !== 'object') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/**
 * A translator over one catalog of namespace `auth`. A key outside the namespace or the catalog
 * gives the key back, as `t` of `i18n` does for a missing key.
 */
export function catalogTranslator(catalog: AuthCatalog = AUTH_MESSAGES_EN, locale = 'en'): AuthTranslate {
  const compiled = new Map<string, IntlMessageFormat>();
  return (key, values) => {
    const prefix = `${AUTH_NAMESPACE}.`;
    const text = key.startsWith(prefix) ? lookup(catalog, key.slice(prefix.length)) : undefined;
    if (text === undefined) return key;
    let format = compiled.get(key);
    if (format === undefined) {
      format = new IntlMessageFormat(text, locale);
      compiled.set(key, format);
    }
    return String(format.format(values as Record<string, string | number | boolean | Date | null | undefined>));
  };
}

/** The English translator: the default `t` of every screen. */
export const englishAuthTranslator: AuthTranslate = catalogTranslator();

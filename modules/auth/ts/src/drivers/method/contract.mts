// The `AuthMethod` driver kind. A method checks one kind of proof and gives the
// identity it proves. It never creates a user or a session: the auth service does that.
import type { Driver } from '@launchwrighthq/kernel';

/** The version of the AuthMethod interface. A breaking change bumps it. */
export const METHOD_SPEC_VERSION = '1';

/**
 * Optional abilities of a method.
 * - `start`: the method has a first step: send a link or a code, or give a redirect URL.
 * - `redirect`: `start` gives a URL to send the browser to, and data to keep in a signed cookie.
 * - `single-use`: a proof works once. A second `verify` of the same proof fails.
 * - `id-token`: `verify` also takes `{ idToken }` from a popup flow.
 */
export type MethodCapability = 'start' | 'redirect' | 'single-use' | 'id-token';

/**
 * What a method learned beside the identity, such as the start parameter of a launch. Flat values,
 * and at most 2048 bytes as JSON. The person who signs in can read them, so they hold no secret.
 */
export type MethodFacts = Readonly<Record<string, string | number | boolean>>;

/** What a method proves. `provider` and `subject` together find the identity row. */
export interface VerifiedIdentity {
  /** `email`, `password`, `telegram`, `google`, or the name of a project method. */
  provider: string;
  /** The id at the provider. Never empty. */
  subject: string;
  /** Lower case. */
  email?: string;
  /** True only when the provider checked that the person controls the email. */
  emailVerified?: boolean;
  displayName?: string;
  /** A BCP 47 tag. */
  locale?: string;
  /**
   * `checked`: the method checked the second factor of the user itself, for example a mail server
   * that checks the code together with the password. The sign-in then opens no challenge. Set it
   * only after the check passed.
   */
  secondFactor?: 'checked';
  /** Facts for the answer of the sign-in (`SignedIn.facts`). No table stores them. */
  facts?: MethodFacts;
  /** The visitor that asked for the link or the code. The proof can come back from another browser. */
  visitorId?: string;
  /** The checked start parameter of a Mini App launch. */
  startParam?: string;
}

/** A message that a method asks the service to send. The service renders and sends it through `mail`. */
export type Delivery =
  | { kind: 'magic-link'; to: string; url: string; expiresAt: Date; locale: string }
  /** `url`: a link that signs in too, in the same message. */
  | { kind: 'email-otp'; to: string; code: string; url?: string; expiresAt: Date; locale: string };

export type LinkUse = { ok: true; email: string; visitorId: string | null } | { ok: false; reason: 'unknown' | 'used' | 'expired' };
export type CodeUse = { ok: true; visitorId: string | null } | { ok: false; reason: 'wrong' | 'locked' | 'expired' | 'none' };

/** Who asked for a link or a code. */
export interface ChallengeOptions {
  /** The visitor of the request. A sign-up in another browser keeps the referral of this visitor. */
  visitorId?: string | undefined;
}

/** The challenge rows of `magic-link` and `email-otp`. The service gives a store on the database. */
export interface ChallengeStore {
  saveLink(tenantId: string, email: string, tokenHash: string, expiresAt: Date, opts?: ChallengeOptions): Promise<void>;
  /** Marks the link used in one statement, so two calls never both succeed. */
  useLink(tenantId: string, tokenHash: string, now: Date): Promise<LinkUse>;
  /**
   * Saves a new code and closes the older open codes of the email, with their links. `linkHash`
   * saves a link of the same message: `useCode` and `useLink` then spend both, and one of two
   * parallel calls passes. Wrong codes close the code only.
   */
  saveCode(tenantId: string, email: string, codeHash: string, expiresAt: Date, opts?: ChallengeOptions & { linkHash?: string }): Promise<void>;
  /** Counts one attempt before the compare, so parallel guesses cannot pass `maxAttempts`. */
  useCode(tenantId: string, email: string, codeHash: string, now: Date, maxAttempts: number): Promise<CodeUse>;
}

/** The password hashes of `password` identities. */
export interface PasswordStore {
  /** The scrypt hash of the `password` identity of `email`, or null. */
  hashOf(tenantId: string, email: string): Promise<string | null>;
  /** Replaces the stored hash of `email`, when the method rehashes a legacy hash after a good sign-in. */
  rehash?(tenantId: string, email: string, hash: string): Promise<void>;
}

/** What a method gets for one call. */
export interface MethodContext {
  tenantId: string;
  ip?: string;
  /** In `start` only: the visitor of the request, when its cookie has a row. */
  visitorId?: string;
  /** The locale of the request, for a delivered message. */
  locale: string;
  /** The origin for absolute URLs, for example `https://app.example.com`. */
  origin: string;
  /** The URL of the route that consumes a magic link, with `{token}` where the token goes. */
  linkUrl: string;
  /** True: this browser must enter the proof itself, as in a link of a signed-in user. A message then holds a code and no link. */
  codeOnly?: boolean;
  /** The URL of the route that ends an OIDC flow for this method. */
  callbackUrl: string;
  now(): Date;
  challenges: ChallengeStore;
  passwords: PasswordStore;
  deliver(d: Delivery): Promise<void>;
  /**
   * Counts one hit of `key` in bucket `bucket` for a rate such as `5/15m`. Over the limit it
   * throws `HttpError(429, 'auth.rate.limited')` with `Retry-After`.
   */
  limit(bucket: string, rate: string, key: string): Promise<void>;
  /**
   * True when the tenant holds the identity row, so a method can limit new accounts and let a known
   * person pass. It reads only. Absent: count each person as new.
   */
  knownIdentity?(provider: string, subject: string): Promise<boolean>;
  /** True the first time `key` is seen within `ttlMs`, false after. A cache outage gives true. */
  once(key: string, ttlMs: number): Promise<boolean>;
  /** HMAC-SHA256 hex under `auth.secret`. */
  hmac(value: string): string;
}

/** The result of `start`. */
export interface StartResult {
  /** True when a message went out (or would have, for an unknown address). */
  sent?: boolean;
  /** The URL to send the browser to. */
  redirect?: string;
  /** Data that must come back to `verify` unchanged. The route keeps it in a signed cookie. */
  carry?: Record<string, string>;
}

/** One sign-in method. Errors are `HttpError` with a 4xx status and an `auth.*` code. */
export interface AuthMethod extends Driver {
  /**
   * The `provider` of every identity of this method. With it, a link start refuses a user who holds
   * the provider. Absent: only the end of the link refuses.
   */
  readonly provider?: string;
  /** The first step. A method without the `start` capability throws `auth.method.unsupported`. */
  start(input: unknown, ctx: MethodContext): Promise<StartResult>;
  /**
   * Checks the proof and gives the identity. A bad proof throws `HttpError` 400, 401 or 410,
   * never a partly trusted result.
   */
  verify(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity>;
}

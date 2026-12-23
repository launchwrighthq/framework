// The typed calls of the sign-in screens to the `auth` routes. The routes are module
// routes, not catalogue endpoints, so this client is written by hand. It imports nothing from the
// kernel or the server, so a browser bundle can take it.

/** What kind of failure an auth call is. The screens branch on this and on `code`. */
export type AuthErrorKind = 'network' | 'invalid' | 'auth' | 'forbidden' | 'not_found' | 'gone' | 'conflict' | 'rate_limited' | 'server' | 'unknown';

function kindOf(status: number): AuthErrorKind {
  if (status === 0) return 'network';
  if (status === 400 || status === 422) return 'invalid';
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 410) return 'gone';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'unknown';
}

/**
 * A failed auth call. `status` is 0 when no response came. `code` is the `auth.*` code of the
 * answer, for example `auth.code.expired`. `retryAfter` holds the seconds of a 429 `Retry-After`.
 */
export class AuthUiError extends Error {
  readonly kind: AuthErrorKind;

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
    opts?: { cause?: unknown },
  ) {
    super(message, opts);
    this.name = 'AuthUiError';
    this.kind = kindOf(status);
  }
}

/** The sign-in options of `GET /auth/options`. */
export interface AuthOptions {
  /** The default method, for example `magic-link` or `email-otp`. */
  default: string;
  /** Every method that is on. */
  methods: string[];
  /** The methods that take an ID token and have no redirect to start. */
  idTokenOnly?: string[];
  redirects: { afterSignIn: string; secondFactor: string };
}

/** What the method learned beside the identity, such as `startParam` of a Mini App launch. */
export type SignInFacts = Record<string, string | number | boolean>;

/** Data that the start of a handoff or a link gives and its end answers. At most 1024 bytes as JSON. Check it before use: another person can have started the join. */
export type JoinContinuation = Record<string, unknown>;

/** The end of a first factor: a session, or the TOTP step. `next` is the page to go to, when the route gives one. */
export type SignInResult = { kind: 'session'; userId: string; next?: string; facts?: SignInFacts } | { kind: 'second-factor'; next?: string };

/** Where a session or a device was. No field is required. */
export interface PlaceView {
  ip?: string;
  country?: string;
  city?: string;
  region?: string;
  timezone?: string;
  tor?: boolean;
  device?: string;
  userAgent?: string;
}

/** One row of `GET /auth/sessions`. */
export interface SessionRow {
  id: string;
  kind: 'user' | 'impersonation' | string;
  method: string | null;
  place: PlaceView;
  /** The place of the last request from another address. */
  lastPlace?: PlaceView | null;
  deviceId?: string | null;
  surface?: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

/** `GET /auth/sessions`: the live sessions and the user's time zone. */
export interface SessionsView {
  sessions: SessionRow[];
  timezone: string;
}

/** One device of `GET /auth/devices`, with its live sessions. */
export interface DeviceRow {
  id: string;
  name: string | null;
  surface: string;
  browser: string | null;
  os: string | null;
  form: string;
  appVersion: string | null;
  timezone: string | null;
  lastPlace: PlaceView;
  firstSeenAt: string;
  lastSeenAt: string;
  current: boolean;
  sessions: SessionRow[];
}

/** `GET /auth/devices`: the devices, the sessions of no device, and the user's time zone. */
export interface DevicesView {
  devices: DeviceRow[];
  unassigned: SessionRow[];
  timezone: string;
}

/** One linked provider of `GET /auth/identities`. No provider subject. */
export interface IdentityRow {
  provider: string;
  email: string | null;
  emailVerified: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** The start of a link: a redirect, a sent code, or a URL for another app. */
export interface LinkStart {
  redirect?: string;
  sent?: boolean;
  url?: string;
}

/** `GET /auth/link/peek`: what a confirm would do, and the target account. */
export interface LinkPeek {
  action: 'attach' | 'nothing' | 'merged' | 'switched' | 'refuse' | 'sign-in' | string;
  reason?: string;
  target: { displayName: string; email: string | null } | null;
}

/** A method proof that links its identity to the session user. `input` is what the sign-in of the method takes. */
export interface LinkProof {
  method: string;
  input: unknown;
}

/** What a confirm did. `switched`: this session now belongs to the other account. */
export interface LinkResult {
  action: 'linked' | 'nothing' | 'merged' | 'switched' | 'handed-off' | string;
  userId: string;
  continuation?: JoinContinuation;
}

/** One signed-in account of this browser. */
export interface AccountRow {
  userId: string;
  displayName: string;
  email: string | null;
  current: boolean;
}

/** One row of `GET /auth/activity`. */
export interface ActivityRow {
  id: string;
  kind: string;
  at: string;
  deviceId: string | null;
  sessionId: string | null;
  place: PlaceView;
  detail: Record<string, unknown>;
}

/** `GET /auth/activity`: the events, newest first, and the user's time zone. */
export interface ActivityView {
  events: ActivityRow[];
  timezone: string;
}

/** The handoff targets of `POST /auth/handoff`. */
export type HandoffTarget = 'web' | 'telegram' | 'pwa' | 'app';

/** One poll of `GET /auth/handoff/wait`: still waiting, or the session of the confirmed user is set. */
export type HandoffWait = { waiting: true } | { waiting: false; userId: string; continuation?: JoinContinuation };

/** The first touch of a visitor for `POST /auth/visitor`. Only the first touch counts. */
export interface VisitorTouch {
  surface?: string;
  channel?: string;
  utm?: Record<string, string>;
  referrer?: string;
  clickId?: string;
  /** The landing path. A same-origin `Referer` header wins over it. */
  landing?: string;
  /** The Mini App `initData`. The server checks it and keeps its start parameter. */
  initData?: string;
}

/** The session of `GET /auth/session`. `banner` is true during an impersonation. */
export interface CurrentSession {
  sessionId: string;
  userId: string;
  kind: string;
  banner: boolean;
  impersonatorId: string | null;
  expiresAt: string;
  /** The facts of a redirect sign-in, for 5 minutes after it. */
  facts?: SignInFacts;
}

/** A new TOTP secret. Show the URI as a QR code and the secret as text. */
export interface TotpEnrollment {
  secret: string;
  uri: string;
}

/** The calls of the screens. Each screen takes the part it needs, so a test passes a fake. */
export interface AuthClient {
  options(): Promise<AuthOptions>;
  requestMagicLink(email: string): Promise<void>;
  requestCode(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<SignInResult>;
  signInWithPassword(email: string, password: string): Promise<SignInResult>;
  /** The CSRF value of the magic-link confirm form. */
  linkCsrf(): Promise<string>;
  confirmMagicLink(token: string, csrf: string): Promise<SignInResult>;
  enrollTotp(): Promise<TotpEnrollment>;
  /** Confirms an enrollment. Gives the recovery codes, once. */
  confirmTotp(code: string): Promise<string[]>;
  /** The second factor of a sign-in. */
  challengeTotp(proof: { code?: string; recoveryCode?: string; trust: boolean }): Promise<SignInResult>;
  regenerateRecoveryCodes(code: string): Promise<string[]>;
  /** The live sessions with the user's time zone. */
  sessions(): Promise<SessionsView>;
  revokeSession(id: string): Promise<void>;
  /** Gives the count of revoked sessions. */
  revokeOtherSessions(): Promise<number>;
  currentSession(): Promise<CurrentSession>;
  /** `restored` is true when the operator's own session is back. */
  stopImpersonation(): Promise<{ restored: boolean }>;
  /** The start URL of a redirect method, such as `google`. A link, not a call. */
  oidcStartUrl(method: string): string;
  /** The devices of the user with their sessions, and the user's time zone. */
  devices(): Promise<DevicesView>;
  forgetDevice(id: string): Promise<void>;
  renameDevice(id: string, name: string): Promise<void>;
  /** Ends every session, this one too. Gives the count. */
  endAllSessions(): Promise<number>;
  identities(): Promise<IdentityRow[]>;
  /** Removes the identity of a provider. `secondFactor` is the code of a step-up. */
  unlink(provider: string, secondFactor?: string): Promise<void>;
  startLink(method: string, input?: unknown): Promise<LinkStart>;
  peekLink(token: string): Promise<LinkPeek>;
  /** Ends a link with a link token, or with the proof of a method, such as `{ email, code }` of `email-otp` after `startLink`. */
  confirmLink(proof: string | LinkProof): Promise<LinkResult>;
  startHandoff(target: HandoffTarget, continuation?: JoinContinuation): Promise<{ url: string }>;
  claimHandoff(token: string): Promise<{ userId: string; continuation?: JoinContinuation }>;
  /** One poll of a visitor browser after a confirm in another app. */
  waitHandoff(): Promise<HandoffWait>;
  touchVisitor(touch?: VisitorTouch): Promise<{ visitorId: string; attached: boolean }>;
  /** Redeems the visitor claim of an installed PWA. */
  claimVisitor(claim: string): Promise<void>;
  /** Sets the user's time zone, or clears it with null. Gives the zone that applies now. */
  setTimezone(timezone: string | null): Promise<string>;
  accounts(): Promise<AccountRow[]>;
  useAccount(userId: string): Promise<void>;
  /** Ends the session of another signed-in account of this browser. */
  signOutAccount(userId: string): Promise<void>;
  /** Ends this session. */
  signOut(): Promise<void>;
  /** `secondFactor` is the code of a step-up. */
  changePassword(password: string, secondFactor?: string): Promise<void>;
  disableTotp(secondFactor?: string): Promise<void>;
  /** The popup flow of a method such as `telegram-oidc`: the ID token of the provider. `nonce` is the raw nonce of `apple`. */
  signInWithIdToken(method: string, idToken: string, nonce?: string): Promise<SignInResult>;
  /** The user's own events with the user's time zone. */
  activity(): Promise<ActivityView>;
  requestPasswordReset(email: string): Promise<void>;
  confirmPasswordReset(token: string, password: string): Promise<void>;
  peekInvite(token: string): Promise<{ email: string | null }>;
  acceptInvite(token: string): Promise<{ roleId: string | null }>;
}

/** A fetch in the shape of the global one. */
export type AuthFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface AuthClientOptions {
  /** The fetch to use. Pass `createClientFetch()` of `@launchwrighthq/client` to send the CSRF header of `http`. Default: the global fetch. */
  fetch?: AuthFetch;
  /** The origin of the API, for example `https://api.example.com`. Default: the page origin. */
  baseUrl?: string;
  /** The prefix of the auth routes, the config `auth.routes.prefix`. Default `/auth`. */
  prefix?: string;
  /**
   * Pins the acting account of this tab. Each call sends `header` (the config
   * `auth.accounts.header`) with the user id that `userId` gives. No id: no header.
   */
  account?: { header: string; userId: () => string | undefined };
}

const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

async function failure(res: Response, url: string): Promise<AuthUiError> {
  const type = res.headers.get('content-type') ?? '';
  const retry = Number(res.headers.get('retry-after') ?? '');
  const retryAfter = Number.isFinite(retry) && retry > 0 ? retry : undefined;
  let body: unknown;
  try {
    body = type.includes('json') ? await res.json() : await res.text();
  } catch (cause) {
    return new AuthUiError(res.status, 'http.error', `${url} answered ${res.status} with a body that cannot be read`, retryAfter, { cause });
  }
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return new AuthUiError(
    res.status,
    typeof error?.code === 'string' ? error.code : 'http.error',
    typeof error?.message === 'string' ? error.message : `${url} answered ${res.status}`,
    retryAfter,
  );
}

function outcome(body: Record<string, unknown>): SignInResult {
  const next = typeof body.next === 'string' ? { next: body.next } : {};
  if (body.secondFactor === 'totp') return { kind: 'second-factor', ...next };
  const facts = typeof body.facts === 'object' && body.facts !== null ? { facts: body.facts as SignInFacts } : {};
  return { kind: 'session', userId: String(body.userId), ...next, ...facts };
}

/**
 * The auth client of the screens. Each call sends the cookies (`credentials: 'include'` with the
 * global fetch), asks for JSON and rejects with `AuthUiError` on a refusal or a network failure.
 */
export function createAuthClient(opts: AuthClientOptions = {}): AuthClient {
  const send: AuthFetch = opts.fetch ?? ((url, init) => fetch(url, { credentials: 'include', ...init }));
  const base = `${(opts.baseUrl ?? '').replace(/\/+$/, '')}${(opts.prefix ?? '/auth').replace(/\/+$/, '')}`;

  async function call(method: 'GET' | 'POST', path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Response> {
    const url = `${base}${path}`;
    const pinned = opts.account?.userId();
    const account = opts.account !== undefined && pinned !== undefined ? { [opts.account.header]: pinned } : {};
    let res: Response;
    try {
      res = await send(url, {
        method,
        headers: { ...(method === 'GET' ? { accept: 'application/json' } : JSON_HEADERS), ...account, ...extra },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      });
    } catch (cause) {
      if (cause instanceof AuthUiError) throw cause;
      if ((cause as { name?: unknown } | null)?.name === 'AbortError') throw cause;
      const status = typeof (cause as { status?: unknown } | null)?.status === 'number' ? (cause as { status: number }).status : 0;
      throw new AuthUiError(status, 'client.network', `${method} ${url} failed before a response`, undefined, { cause });
    }
    if (!res.ok) throw await failure(res, url);
    return res;
  }

  const json = async <T,>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> => (await (await call(method, path, body)).json()) as T;
  const stepUp = (code: string | undefined): Record<string, string> => (code === undefined ? {} : { 'x-second-factor': code });

  return {
    options: () => json<AuthOptions>('GET', '/options'),
    requestMagicLink: async (email) => void (await call('POST', '/magic-link', { email })),
    requestCode: async (email) => void (await call('POST', '/otp', { email })),
    verifyCode: async (email, code) => outcome(await json('POST', '/otp/verify', { email, code })),
    signInWithPassword: async (email, password) => outcome(await json('POST', '/password', { email, password })),
    linkCsrf: async () => (await json<{ csrf: string }>('GET', '/link-csrf')).csrf,
    confirmMagicLink: async (token, csrf) => outcome(await json('POST', `/magic-link/${encodeURIComponent(token)}`, { token, csrf })),
    enrollTotp: () => json<TotpEnrollment>('POST', '/totp/enroll'),
    confirmTotp: async (code) => (await json<{ recoveryCodes: string[] }>('POST', '/totp/verify', { code })).recoveryCodes,
    challengeTotp: async (proof) => outcome(await json('POST', '/totp/verify', proof)),
    regenerateRecoveryCodes: async (code) => (await json<{ recoveryCodes: string[] }>('POST', '/totp/recovery-codes', { code })).recoveryCodes,
    sessions: () => json<SessionsView>('GET', '/sessions'),
    revokeSession: async (id) => void (await call('POST', `/sessions/${encodeURIComponent(id)}/revoke`)),
    revokeOtherSessions: async () => (await json<{ revoked: number }>('POST', '/sessions/revoke-others')).revoked,
    currentSession: () => json<CurrentSession>('GET', '/session'),
    stopImpersonation: () => json<{ restored: boolean }>('POST', '/impersonate/stop'),
    oidcStartUrl: (method) => `${base}/oidc/${encodeURIComponent(method)}/start`,
    devices: () => json<DevicesView>('GET', '/devices'),
    forgetDevice: async (id) => void (await call('POST', `/devices/${encodeURIComponent(id)}/forget`)),
    renameDevice: async (id, name) => void (await call('POST', `/devices/${encodeURIComponent(id)}/rename`, { name })),
    endAllSessions: async () => (await json<{ ended: number }>('POST', '/sessions/end-all')).ended,
    identities: async () => (await json<{ identities: IdentityRow[] }>('GET', '/identities')).identities,
    unlink: async (provider, secondFactor) => void (await call('POST', `/identities/${encodeURIComponent(provider)}/unlink`, {}, stepUp(secondFactor))),
    startLink: (method, input) => json<LinkStart>('POST', `/link/${encodeURIComponent(method)}/start`, input ?? {}),
    peekLink: (token) => json<LinkPeek>('GET', `/link/peek?token=${encodeURIComponent(token)}`),
    confirmLink: (proof) => json<LinkResult>('POST', '/link/confirm', typeof proof === 'string' ? { token: proof } : { method: proof.method, input: proof.input }),
    startHandoff: (target, continuation) => json<{ url: string }>('POST', '/handoff', { target, ...(continuation !== undefined ? { continuation } : {}) }),
    claimHandoff: (token) => json<{ userId: string; continuation?: JoinContinuation }>('POST', '/handoff/claim', { token }),
    waitHandoff: async () => {
      const body = await json<{ waiting?: boolean; userId?: string; continuation?: JoinContinuation }>('GET', '/handoff/wait');
      if (body.waiting === true) return { waiting: true };
      return { waiting: false, userId: String(body.userId), ...(body.continuation !== undefined ? { continuation: body.continuation } : {}) };
    },
    touchVisitor: (touch) => json<{ visitorId: string; attached: boolean }>('POST', '/visitor', touch ?? {}),
    claimVisitor: async (claim) => void (await call('POST', '/visitor/claim', { claim })),
    setTimezone: async (timezone) => (await json<{ timezone: string }>('POST', '/timezone', { timezone })).timezone,
    accounts: async () => (await json<{ accounts: AccountRow[] }>('GET', '/accounts')).accounts,
    useAccount: async (userId) => void (await call('POST', `/accounts/${encodeURIComponent(userId)}/use`)),
    signOutAccount: async (userId) => void (await call('POST', `/accounts/${encodeURIComponent(userId)}/sign-out`)),
    signOut: async () => void (await call('POST', '/sign-out')),
    changePassword: async (password, secondFactor) => void (await call('POST', '/password/change', { password }, stepUp(secondFactor))),
    disableTotp: async (secondFactor) => void (await call('POST', '/totp/disable', {}, stepUp(secondFactor))),
    signInWithIdToken: async (method, idToken, nonce) => outcome(await json('POST', `/oidc/${encodeURIComponent(method)}/id-token`, { idToken, ...(nonce !== undefined ? { nonce } : {}) })),
    activity: () => json<ActivityView>('GET', '/activity'),
    requestPasswordReset: async (email) => void (await call('POST', '/password/reset', { email })),
    confirmPasswordReset: async (token, password) => void (await call('POST', '/password/reset/confirm', { token, password })),
    peekInvite: (token) => json<{ email: string | null }>('GET', `/invites/peek?token=${encodeURIComponent(token)}`),
    acceptInvite: (token) => json<{ roleId: string | null }>('POST', '/invites/accept', { token }),
  };
}

// The auth service: sign-in through a method, find or
// create the user, the device and the visitor of the sign-in, the second factor, sessions,
// impersonation, passwords with reset, and invites. The routes in `http/` call it; a project can
// call it too.
import type { AuditLog } from '@launchwrighthq/audit';
import type { CacheManager } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { HttpError, type RatePolicies } from '@launchwrighthq/http';
import { ACTOR_VIAS, type Actor, type ActorVia, type Clock, systemClock } from '@launchwrighthq/kernel';
import type { RbacService } from '@launchwrighthq/rbac';
import type { AuthConfig } from '../config.mts';
import type { Delivery, MethodContext, StartResult } from '../drivers/method/contract.mts';
import { hashPassword, PasswordMethod } from '../drivers/method/password.mts';
import { AUTH_DEVICE_NEW, AUTH_SIGNED_IN, AUTH_USER_CREATED } from '../events.mts';
import type { Place } from '../schema/index.mts';
import type { AuthActivity } from './activity.mts';
import type { DbChallengeStore } from './challenges.mts';
import { hmacHex, normalEmail, randomToken, signValue, verifySigned } from './crypto.mts';
import type { DeviceRow, DeviceService, Surface } from './devices.mts';
import { authError } from './errors.mts';
import type { LinkTokenRow, LinkTokenService } from './link-tokens.mts';
import type { AuthMethodManager } from './methods.mts';
import type { PeerMailSender } from './peers.mts';
import { limitAttempt } from './rate.mts';
import type { SecondFactorManager } from './second-factor.mts';
import type { SessionActor, SessionInfo, SessionService, Transport } from './sessions.mts';
import type { TotpService } from './totp.mts';
import type { Resolution, User, UserRepository } from './users.mts';
import type { VisitorService } from './visitors.mts';

/** The leaf that lets an actor start an impersonation. */
export const IMPERSONATE_PERMISSION = 'auth.impersonate';

/** The facts of the request that signs in. The routes build it from the request context. */
export interface SignInRequest {
  tenantId: string;
  ip?: string;
  locale: string;
  /** The origin of absolute URLs. */
  origin: string;
  /** The URL that consumes a magic link, with `{token}`. */
  linkUrl: string;
  /** The `oidc.callback` URL of the method. */
  callbackUrl: string;
  place: Place;
  /** The trusted-browser cookie of the request. */
  trustedCookie?: string;
  /** The device key of the client (`x-lw-device`). With it, the session gets a device row. */
  deviceKey?: string;
  surface?: Surface;
  /** `bearer` gives the token in the answer body and sets no cookie. Default `cookie`. */
  transport?: Transport;
  /** False: a short session (`auth.sessions.shortMs`). */
  remember?: boolean;
  /** The IANA zone of the client (`x-lw-timezone`). */
  timezone?: string;
  /** The visitor cookie of the request. A sign-in attaches the visitor to the user. */
  visitorCookie?: string;
}

/** A sign-in that is done. */
export interface SignedIn {
  kind: 'session';
  token: string;
  session: SessionInfo;
  user: User;
  how: Resolution;
  /** The device of the session, when the client sent a device key. */
  device?: DeviceRow;
}

/** A sign-in that needs the second factor. `challenge` goes into a short cookie. */
export interface SecondFactorNeeded {
  kind: 'second-factor';
  challenge: string;
  user: User;
  how: Resolution;
}

export type SignInOutcome = SignedIn | SecondFactorNeeded;

/** The proof of the second factor: a TOTP code or a recovery code. */
export interface SecondFactorProof {
  code?: string;
  recoveryCode?: string;
  /** True: trust this browser for `auth.totp.trustMs`. */
  trust?: boolean;
}

export interface AuthDeps {
  db: Db;
  config: AuthConfig;
  methods: AuthMethodManager;
  users: UserRepository;
  sessions: SessionService;
  totp: TotpService;
  factors: SecondFactorManager;
  devices: DeviceService;
  visitors: VisitorService;
  linkTokens: LinkTokenService;
  activity: AuthActivity;
  challenges: DbChallengeStore;
  rbac: RbacService;
  audit: AuditLog;
  /** `MAIL` of the `mail` module. Only a mail feature calls it, and boot refuses one without `mail`. */
  mail: () => PeerMailSender;
  cache: () => CacheManager;
  /** The named policies of the `ratelimit` module (`RATE_POLICIES` of `http`), when it is installed. */
  policies?: () => RatePolicies | undefined;
  /** The time source. Default: `systemClock`. The provider binds `CLOCK`. */
  clock?: Clock;
}

/** The parts of a sign-in request that `openSession` reads. */
export type OpenRequest = Pick<SignInRequest, 'tenantId' | 'place' | 'deviceKey' | 'surface' | 'transport' | 'remember' | 'timezone' | 'visitorCookie'> & { locale?: string };

export class AuthService {
  constructor(protected readonly deps: AuthDeps) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  get config(): AuthConfig {
    return this.deps.config;
  }

  get sessions(): SessionService {
    return this.deps.sessions;
  }

  get totp(): TotpService {
    return this.deps.totp;
  }

  get users(): UserRepository {
    return this.deps.users;
  }

  get methods(): AuthMethodManager {
    return this.deps.methods;
  }

  get factors(): SecondFactorManager {
    return this.deps.factors;
  }

  /** The context that a method gets for one call. */
  context(req: SignInRequest): MethodContext {
    const { config } = this.deps;
    return {
      tenantId: req.tenantId,
      ...(req.ip !== undefined ? { ip: req.ip } : {}),
      locale: req.locale,
      origin: req.origin,
      linkUrl: req.linkUrl,
      callbackUrl: req.callbackUrl,
      now: () => this.now(),
      challenges: this.deps.challenges,
      passwords: this.deps.challenges,
      deliver: (d) => this.deliver(d),
      limit: (bucket, rate, key) => limitAttempt(this.deps, req, bucket, rate, key, this.now().getTime()),
      once: async (key, ttlMs) => {
        const count = await this.deps.cache().incr(`auth:once:${hmacHex(config.secret, key)}`, 1, ttlMs);
        return count === null || count === 1;
      },
      hmac: (value) => hmacHex(config.secret, value),
    };
  }

  /** The first step of a method: send a link or a code, or give a redirect URL. */
  start(method: string, input: unknown, req: SignInRequest): Promise<StartResult> {
    return this.deps.methods.method(method).start(input, this.context(req));
  }

  /**
   * Checks the proof through the method, then finds or creates the user (merge on a verified
   * email when `auth.mergeVerifiedEmail` is on). A user with the second factor on gets a
   * challenge, unless the request comes from a trusted browser of that user. A wrong credential
   * writes `sign-in.failed` for the user of the email, when there is one.
   */
  async signIn(method: string, input: unknown, req: SignInRequest): Promise<SignInOutcome> {
    const identity = await this.deps.methods
      .method(method)
      .verify(input, this.context(req))
      .catch(async (err: unknown) => {
        await this.failed(err, req, input, method);
        throw err;
      });
    const { user, how } = await this.deps.users.resolve(req.tenantId, identity, {
      mergeVerifiedEmail: this.deps.config.mergeVerifiedEmail,
      signUp: this.deps.config.signUp,
    });
    if (user.status !== 'active') throw authError(403, 'auth.user.blocked', 'This account is blocked');
    if ((await this.deps.factors.driver().enabled(user.id)) && !(await this.deps.totp.trusted(user.id, req.trustedCookie))) {
      return { kind: 'second-factor', challenge: this.challenge(req.tenantId, user.id, method), user, how };
    }
    return { kind: 'session', ...(await this.openSession(user, method, req, how)), user, how };
  }

  /**
   * Writes `sign-in.failed` (or `locked` on a 429) for a known email of a refused sign-in. The
   * password method gives the address of a user name (`nameDomain`).
   */
  protected async failed(err: unknown, req: SignInRequest, input: unknown, method?: string): Promise<void> {
    if (!(err instanceof HttpError) || (err.code !== 'auth.credentials.invalid' && err.code !== 'auth.rate.limited')) return;
    const email = (input as { email?: unknown } | null)?.email;
    if (typeof email !== 'string') return;
    const driver = method === undefined ? undefined : this.deps.methods.method(method);
    const user = await this.deps.users.findByEmail(req.tenantId, driver instanceof PasswordMethod ? driver.addressOf(email) : email);
    if (user === undefined) return;
    const kind = err.code === 'auth.rate.limited' ? 'locked' : 'sign-in.failed';
    await this.deps.activity.record(this.deps.db, { tenantId: req.tenantId, kind, at: this.now(), userId: user.id, place: req.place });
  }

  /**
   * Opens a session for a user in one transaction: the device of the request (when it has a device
   * key), the session (a live session of the same device ends as `replaced`), the `sign-in` event,
   * and `device.new` for a known user on a new device. A new user's first device sends nothing.
   * Then the visitor of the request joins the user. Writes the audit row `auth.sign-in`.
   */
  async openSession(user: User, method: string, req: OpenRequest, how: Resolution = 'found'): Promise<{ token: string; session: SessionInfo; device?: DeviceRow }> {
    const now = this.now();
    const opened = await this.deps.db.transaction(async (tx) => {
      const seen =
        req.deviceKey === undefined
          ? undefined
          : await this.deps.devices.seen(
              { tenantId: req.tenantId, userId: user.id },
              {
                deviceKey: req.deviceKey,
                surface: req.surface ?? 'browser',
                ...(req.timezone !== undefined ? { timezone: req.timezone } : {}),
                ...(req.locale !== undefined ? { locale: req.locale } : {}),
              },
              req.place,
              tx,
            );
      const created = await this.deps.sessions.create(
        {
          tenantId: req.tenantId,
          userId: user.id,
          method,
          place: req.place,
          ...(seen !== undefined ? { deviceId: seen.device.id } : {}),
          ...(req.surface !== undefined ? { surface: req.surface } : {}),
          ...(req.transport !== undefined ? { transport: req.transport } : {}),
          ...(req.remember !== undefined ? { remember: req.remember } : {}),
        },
        tx,
      );
      const deviceId = seen?.device.id ?? null;
      if (seen !== undefined) await this.deps.devices.countSession(seen.device.id, tx);
      const { activity } = this.deps;
      await activity.record(tx, { tenantId: req.tenantId, kind: 'sign-in', at: now, userId: user.id, sessionId: created.session.id, deviceId, place: req.place, detail: { method } });
      const newDevice = seen?.isNew === true && how !== 'created';
      if (newDevice && seen !== undefined) {
        await activity.record(tx, { tenantId: req.tenantId, kind: 'device.new', at: now, userId: user.id, sessionId: created.session.id, deviceId, place: req.place });
        await activity.emit(tx, AUTH_DEVICE_NEW, { userId: user.id, deviceId: seen.device.id, place: req.place }, req.tenantId);
      }
      if (how === 'created') await activity.emit(tx, AUTH_USER_CREATED, { userId: user.id, tenantId: req.tenantId, how: method }, req.tenantId);
      await activity.emit(tx, AUTH_SIGNED_IN, { userId: user.id, sessionId: created.session.id, deviceId, method, newDevice }, req.tenantId);
      return { ...created, ...(seen !== undefined ? { device: seen.device } : {}) };
    });
    await this.deps.audit.record({
      actor: { userId: user.id, tenantId: req.tenantId, via: 'session' },
      action: 'auth.sign-in',
      entity: 'session',
      entityId: opened.session.id,
      before: null,
      after: { method, place: req.place },
      tenantId: req.tenantId,
    });
    if (req.visitorCookie !== undefined) {
      const visitor = await this.deps.visitors.find(req.tenantId, req.visitorCookie);
      if (visitor !== undefined && visitor.userId === null) await this.deps.visitors.attach(req.tenantId, visitor.id, user.id);
    }
    return opened;
  }

  /** A signed second-factor challenge: tenant, user, method and expiry. */
  protected challenge(tenantId: string, userId: string, method: string): string {
    const expires = this.now().getTime() + this.deps.config.totp.challengeMs;
    return signValue(this.deps.config.secret, ['2fa', tenantId, userId, method, String(expires), randomToken(8)].join('~'));
  }

  /**
   * Ends a sign-in that needs the second factor. The attempts per user are limited to 5 per 5
   * minutes. A bad challenge gives 401 `auth.challenge.invalid`; a wrong code 401
   * `auth.totp.invalid` and a `sign-in.failed` event; the limit a `locked` event.
   */
  async completeSecondFactor(
    challenge: string | undefined,
    proof: SecondFactorProof,
    req: SignInRequest,
  ): Promise<SignedIn & { trusted?: { value: string; expiresAt: Date } }> {
    const value = challenge === undefined ? null : verifySigned(this.deps.config.secret, challenge);
    const [tag, tenantId, userId, method, expires] = value?.split('~') ?? [];
    if (tag !== '2fa' || tenantId !== req.tenantId || userId === undefined || method === undefined || Number(expires) <= this.now().getTime()) {
      throw authError(401, 'auth.challenge.invalid', 'The second-factor step has expired. Sign in again');
    }
    const record = (kind: 'locked' | 'sign-in.failed' | 'recovery.used') =>
      this.deps.activity.record(this.deps.db, { tenantId, kind, at: this.now(), userId, place: req.place });
    await limitAttempt(this.deps, { tenantId, ip: req.ip }, 'totp.user', '5/5m', userId, this.now().getTime()).catch(async (err: unknown) => {
      await record('locked');
      throw err;
    });
    const result = await this.deps.factors.driver().verify(userId, {
      ...(proof.code !== undefined ? { code: proof.code } : {}),
      ...(proof.code === undefined && proof.recoveryCode !== undefined ? { recoveryCode: proof.recoveryCode } : {}),
    });
    if (!result.ok) {
      await record('sign-in.failed');
      throw authError(401, 'auth.totp.invalid', 'The code is not valid');
    }
    if (result.via === 'recovery-code') await record('recovery.used');
    const user = await this.deps.users.find(tenantId, userId);
    if (user === undefined || user.status !== 'active') throw authError(403, 'auth.user.blocked', 'This account is blocked');
    const opened = await this.openSession(user, method, req);
    const trusted = proof.trust === true ? await this.deps.totp.trust(userId, req.place, opened.device?.id) : undefined;
    return { kind: 'session', ...opened, user, how: 'found', ...(trusted !== undefined ? { trusted } : {}) };
  }

  /**
   * True when the user holds a role of `auth.totp.requiredFor` and has no second factor on. The
   * session guard then allows only the enrollment routes. `roles` reads the roles
   * of the actor, so a request reads them once for this check and its permission guard.
   */
  async secondFactorMissing(actor: SessionActor, roles?: () => Promise<ReadonlyArray<{ slug: string }>>): Promise<boolean> {
    const required = this.deps.config.totp.requiredFor;
    if (required.length === 0 || actor.kind === 'impersonation') return false;
    const held = roles === undefined ? await this.deps.rbac.rolesOf(actor.userId, actor.tenantId) : await roles();
    if (!held.some((r) => required.includes(r.slug))) return false;
    return !(await this.deps.factors.driver().enabled(actor.userId));
  }

  /** Confirms a TOTP enrollment and writes `totp.on`. Gives the recovery codes once. */
  async confirmTotp(actor: SessionActor, code: string): Promise<string[]> {
    const codes = await this.deps.totp.confirm(actor, code);
    await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'totp.on', at: this.now(), userId: actor.userId, sessionId: actor.sessionId });
    return codes;
  }

  /** Turns TOTP off and writes `totp.off`. The route asks for the step-up first. */
  async disableTotp(actor: SessionActor): Promise<void> {
    await this.deps.totp.disable(actor);
    await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'totp.off', at: this.now(), userId: actor.userId, sessionId: actor.sessionId });
  }

  /**
   * Starts an impersonation of `userId` by `actor`. The actor needs
   * `auth.impersonate`, must not be in an impersonation already, and must hold every leaf of the
   * target in each scope where the target holds one (global roles and every tenant, rule of
   * `SessionService.leavesBeyond`), so an impersonation never gives more rights. The new session
   * has kind `impersonation`, the idle TTL `auth.impersonation.idleMs`, the banner flag, and the
   * real user in `impersonator_id`. Writes the audit row `auth.impersonate.start` as the real user.
   */
  async impersonate(actor: Actor & { kind?: string }, userId: string, place: Place): Promise<{ token: string; session: SessionInfo }> {
    if (actor.impersonatorId !== undefined || actor.kind === 'impersonation') {
      throw authError(403, 'auth.impersonate.nested', 'An impersonation cannot start another impersonation');
    }
    if (!(await this.deps.rbac.can(actor, IMPERSONATE_PERMISSION))) {
      throw authError(403, 'auth.denied', `This needs the permission ${IMPERSONATE_PERMISSION}`);
    }
    const target = await this.deps.users.find(actor.tenantId, userId);
    if (target === undefined) throw authError(404, 'auth.user.unknown', 'The user does not exist');
    if (target.id === actor.userId) throw authError(400, 'auth.impersonate.self', 'You cannot impersonate yourself');
    if (target.status !== 'active') throw authError(409, 'auth.user.blocked', 'This account is blocked');
    if (actor.via !== 'system') {
      const extra = await this.deps.sessions.leavesBeyond(actor.userId, target.id, actor.tenantId);
      if (extra.length > 0) {
        throw authError(403, 'auth.impersonate.escalation', `The user holds permissions that you do not hold: ${extra.join(', ')}`);
      }
    }
    const created = await this.deps.sessions.create({
      tenantId: actor.tenantId,
      userId: target.id,
      method: 'impersonation',
      place,
      kind: 'impersonation',
      impersonatorId: actor.userId,
    });
    await this.deps.audit.record({
      actor,
      action: 'auth.impersonate.start',
      entity: 'user',
      entityId: target.id,
      before: null,
      after: { sessionId: created.session.id },
      tenantId: actor.tenantId,
    });
    return created;
  }

  /**
   * Replaces the recovery codes of the actor with 10 new ones, after a good TOTP code. The TOTP
   * attempts count in the limit of the second factor (5 per 5 minutes). TOTP off gives 409
   * `auth.totp.state`, a wrong code 401 `auth.totp.invalid`. Writes `auth.totp.recovery.regenerate`.
   */
  async regenerateRecoveryCodes(actor: SessionActor, code: string): Promise<string[]> {
    if (!(await this.deps.totp.enabled(actor.userId))) throw authError(409, 'auth.totp.state', 'TOTP is not on');
    await limitAttempt(this.deps, { tenantId: actor.tenantId }, 'totp.user', '5/5m', actor.userId, this.now().getTime());
    if (!(await this.deps.totp.consume(actor.userId, code))) throw authError(401, 'auth.totp.invalid', 'The code is not valid');
    const codes = await this.deps.totp.newRecoveryCodes(actor.userId);
    await this.deps.audit.record({
      actor,
      action: 'auth.totp.recovery.regenerate',
      entity: 'user',
      entityId: actor.userId,
      before: null,
      after: { count: codes.length },
      tenantId: actor.tenantId,
    });
    return codes;
  }

  /** Ends the impersonation session of `actor`. Writes `auth.impersonate.stop`, with the real user in `impersonator_id`. */
  async stopImpersonation(actor: SessionActor): Promise<SessionInfo> {
    if (actor.impersonatorId === undefined || actor.kind !== 'impersonation') {
      throw authError(409, 'auth.impersonate.none', 'This session is not an impersonation');
    }
    const s = await this.deps.sessions.end(actor.sessionId, 'impersonation-stopped', actor);
    await this.deps.audit.record({
      actor,
      action: 'auth.impersonate.stop',
      entity: 'user',
      entityId: actor.userId,
      before: { sessionId: s.id },
      after: null,
      tenantId: actor.tenantId,
    });
    return s;
  }

  /** The `password` method with its hash settings, or 500 `auth.password.method` when a project replaced it. */
  /** The reset settings, or 404 `auth.password-reset.off` for `passwordReset: false`. */
  protected passwordReset(): Exclude<AuthConfig['passwordReset'], false> {
    const reset = this.deps.config.passwordReset;
    if (reset === false) throw authError(404, 'auth.password-reset.off', 'Password reset is off');
    return reset;
  }

  protected passwordMethod(): PasswordMethod {
    const method = this.deps.methods.method('password');
    if (!(method instanceof PasswordMethod)) throw authError(500, 'auth.password.method', 'The password method is replaced and has no hash settings');
    return method;
  }

  /**
   * Sets the password of a user: the scrypt hash goes into the `password` identity of the
   * user's email. Only the user or a `system` actor can set it. The `password` method must be on.
   * Writes `password.changed`.
   */
  async setPassword(actor: Actor, userId: string, password: string): Promise<void> {
    if (actor.via !== 'system' && actor.userId !== userId) throw authError(403, 'auth.denied', 'You can set only your own password');
    const method = this.passwordMethod();
    if (password.length < method.config.minLength || password.length > 1024) {
      throw authError(400, 'auth.password.length', `A password has ${method.config.minLength} to 1024 characters`);
    }
    const user = await this.deps.users.find(actor.tenantId, userId);
    if (user === undefined) throw authError(404, 'auth.user.unknown', 'The user does not exist');
    if (user.email === null) throw authError(400, 'auth.password.email', 'A password needs an account with an email');
    const hash = await hashPassword(password, method.config);
    await this.deps.users.link(actor.tenantId, userId, { provider: 'password', subject: user.email, email: user.email, emailVerified: false }, hash);
    await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'password.changed', at: this.now(), userId });
    await this.deps.audit.record({
      actor,
      action: 'auth.password.set',
      entity: 'user',
      entityId: userId,
      before: null,
      after: { password: 'set' },
      tenantId: actor.tenantId,
    });
  }

  /**
   * Sends a password reset link to `email`. The answer never tells whether the
   * account exists: an unknown email, an account without the `password` method or a blocked
   * account sends nothing. The requests per email are limited by `auth.passwordReset.perEmail`.
   * A user name under `nameDomain` stands for its address. `passwordReset: false` gives 404
   * `auth.password-reset.off`.
   */
  async requestPasswordReset(email: string, req: SignInRequest): Promise<void> {
    const reset = this.passwordReset();
    const address = this.passwordMethod().addressOf(email);
    await limitAttempt(this.deps, req, 'password-reset.email', reset.perEmail, address, this.now().getTime());
    const user = await this.deps.users.findByEmail(req.tenantId, address);
    if (user === undefined || user.status !== 'active') return;
    const { token, row } = await this.deps.linkTokens.mint({ tenantId: req.tenantId, kind: 'password-reset', userId: user.id, intent: 'reset' });
    const url = (reset.url ?? `${req.origin}/reset-password?token={token}`).replace('{token}', token);
    const minutes = Math.max(1, Math.round((row.expiresAt.getTime() - this.now().getTime()) / 60_000));
    const template = this.deps.config.mail.passwordResetTemplate;
    if (template !== undefined) {
      await this.deps.mail().send({ template, locale: req.locale, vars: { url, minutes }, to: address });
      return;
    }
    await this.deps.mail().send({
      to: address,
      subject: 'Reset your password',
      text: `Open this link to set a new password:\n\n${url}\n\nThe link works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email.`,
    });
  }

  /**
   * Sets a new password from a reset link and ends every session of the user as
   * `password-reset`. A spent, expired or unknown link gives 410 `auth.reset.invalid`.
   */
  async confirmPasswordReset(tenantId: string, token: string, password: string): Promise<{ userId: string }> {
    this.passwordReset();
    const method = this.passwordMethod();
    if (password.length < method.config.minLength || password.length > 1024) {
      throw authError(400, 'auth.password.length', `A password has ${method.config.minLength} to 1024 characters`);
    }
    const row = await this.deps.linkTokens.spend(tenantId, token, 'password-reset');
    if (row?.userId == null) throw authError(410, 'auth.reset.invalid', 'The reset link is not valid. Ask for a new one');
    const system: Actor = { userId: 'system', tenantId, via: 'system' };
    await this.setPassword(system, row.userId, password);
    await this.deps.sessions.endAll(tenantId, row.userId, 'password-reset', system);
    return { userId: row.userId };
  }

  /**
   * Invites `email` to the tenant. The invite is a link token of kind `invite`
   * with the email, the role and the channel of the inviter in its continuation. The mail goes to
   * the address. Gives the id. The inviter must hold every leaf of the role (403
   * `auth.invite.not-held`), so an invite never grants more than the inviter holds. `invites:
   * false` gives 404 `auth.invite.off`.
   */
  async invite(actor: Actor, input: { email: string; roleId?: string }, origin: string, locale: string): Promise<{ id: string; expiresAt: Date }> {
    const invites = this.deps.config.invites;
    if (invites === false) throw authError(404, 'auth.invite.off', 'Invites are off');
    const email = normalEmail(input.email);
    if (input.roleId !== undefined) await this.assertInviterHolds(actor, input.roleId);
    const { token, row } = await this.deps.linkTokens.mint({
      tenantId: actor.tenantId,
      kind: 'invite',
      userId: actor.userId,
      intent: 'invite',
      continuation: { email, inviterVia: actor.via ?? 'session', ...(input.roleId !== undefined ? { roleId: input.roleId } : {}) },
    });
    const url = (invites.url ?? `${origin}/invite?token={token}`).replace('{token}', token);
    const template = this.deps.config.mail.inviteTemplate;
    if (template !== undefined) await this.deps.mail().send({ template, locale, vars: { url }, to: email });
    else await this.deps.mail().send({ to: email, subject: 'You are invited', text: `You are invited. Open this link to accept:\n\n${url}\n\nIf you did not expect it, ignore this email.` });
    await this.deps.audit.record({ actor, action: 'auth.invite.create', entity: 'invite', entityId: row.id, before: null, after: { roleId: input.roleId ?? null }, tenantId: actor.tenantId });
    return { id: row.id, expiresAt: row.expiresAt };
  }

  /** 404 `auth.invite.role` for an unknown role, 403 `auth.invite.not-held` when the inviter lacks a leaf of it. */
  protected async assertInviterHolds(inviter: Actor, roleId: string): Promise<void> {
    const check = await this.deps.rbac.assignCheck(inviter, roleId, inviter.tenantId);
    if (check === undefined) throw authError(404, 'auth.invite.role', 'The role does not exist');
    if (check.missing.length > 0) {
      throw authError(403, 'auth.invite.not-held', `The inviter does not hold ${check.missing.join(', ')} of role "${check.role.slug}"`);
    }
  }

  /**
   * Accepts an invite for the signed-in user. The user's email must be the invited email (409
   * `auth.invite.email`). The role of the invite is assigned in the tenant after a second check
   * that the inviter still holds every leaf of it (403 `auth.invite.not-held`). The audit row
   * `auth.invite.assign` names the inviter as the actor. A spent, expired or unknown invite gives
   * 410 `auth.invite.invalid`.
   */
  async acceptInvite(actor: SessionActor, token: string): Promise<{ roleId: string | null }> {
    const peek = await this.deps.linkTokens.peek(actor.tenantId, token, 'invite');
    if (peek === null) throw authError(410, 'auth.invite.invalid', 'The invite is not valid');
    const email = String(peek.continuation?.email ?? '');
    const user = await this.deps.users.find(actor.tenantId, actor.userId);
    if (user?.email !== email) throw authError(409, 'auth.invite.email', 'Sign in with the invited email to accept');
    const roleId = typeof peek.continuation?.roleId === 'string' ? peek.continuation.roleId : null;
    const inviter = inviterOf(peek, actor.tenantId);
    if (roleId !== null) await this.assertInviterHolds(inviter, roleId);
    const row = await this.deps.linkTokens.spend(actor.tenantId, token, 'invite');
    if (row === null) throw authError(410, 'auth.invite.invalid', 'The invite is not valid');
    if (roleId !== null) {
      await this.deps.rbac.assign({ userId: 'system', tenantId: actor.tenantId, via: 'system' }, actor.userId, roleId, actor.tenantId);
      await this.deps.audit.record({ actor: inviter, action: 'auth.invite.assign', entity: 'user', entityId: actor.userId, before: null, after: { roleId }, tenantId: actor.tenantId, meta: { inviteId: row.id } });
    }
    await this.deps.audit.record({ actor, action: 'auth.invite.accept', entity: 'invite', entityId: row.id, before: null, after: { roleId }, tenantId: actor.tenantId });
    return { roleId };
  }

  /** Sends a magic link or an email code through `mail`: the configured template, or a plain message. */
  protected async deliver(d: Delivery): Promise<void> {
    const minutes = Math.max(1, Math.round((d.expiresAt.getTime() - this.now().getTime()) / 60_000));
    const mail = this.deps.mail();
    const template = d.kind === 'magic-link' ? this.deps.config.mail.magicLinkTemplate : this.deps.config.mail.emailOtpTemplate;
    const vars = d.kind === 'magic-link' ? { url: d.url, minutes } : { code: d.code, minutes };
    if (template !== undefined) {
      await mail.send({ template, locale: d.locale, vars, to: d.to });
      return;
    }
    if (d.kind === 'magic-link') {
      await mail.send({
        to: d.to,
        subject: 'Your sign-in link',
        text: `Open this link to sign in:\n\n${d.url}\n\nThe link works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email.`,
      });
    } else {
      await mail.send({
        to: d.to,
        subject: `Your sign-in code: ${d.code}`,
        text: `Your sign-in code is ${d.code}.\n\nIt expires in ${minutes} minutes. If you did not ask for it, ignore this email.`,
      });
    }
  }
}

/** The inviter of an invite token, with the channel that `invite` stored. An unknown channel counts as `session`. */
function inviterOf(row: LinkTokenRow, tenantId: string): Actor {
  const stored = row.continuation?.inviterVia;
  const via = ACTOR_VIAS.find((v) => v === stored) ?? ('session' satisfies ActorVia);
  return { userId: row.userId ?? '', tenantId, via };
}

// The sign-in part of `AuthService`: the method calls, the second factor of a sign-in, the session
// that a sign-in opens, and the mail of a magic link or a code.
import type { Db } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { systemClock } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';
import type { Delivery, MethodContext, MethodFacts, StartResult, VerifiedIdentity } from '../drivers/method/contract.mts';
import { PasswordMethod } from '../drivers/method/password.mts';
import { deviceNew, signedIn, userCreated } from '../events.mts';
import type { AuthDeps, OpenRequest, SecondFactorProof, SignedIn, SignInOutcome, SignInRequest } from './auth.mts';
import { hmacHex, randomToken, signValue, verifySigned } from './crypto.mts';
import type { DeviceRow } from './devices.mts';
import { authError } from './errors.mts';
import { assertFacts, decodeFacts, encodeFacts } from './facts.mts';
import { limitAttempt } from './rate.mts';
import type { SessionInfo } from './sessions.mts';
import { signUpVisitor, telegramHandoff } from './sign-up-visitor.mts';
import type { Resolution, User } from './users.mts';

/** The time of the auth service: `deps.clock`, else the system clock. */
export function nowOf(deps: AuthDeps): Date {
  return (deps.clock ?? systemClock).date();
}

/** Signs users in through the methods and opens their sessions. */
export class AuthSignIn {
  constructor(private readonly deps: AuthDeps) {}

  /** The context that a method gets for one call. */
  context(req: SignInRequest): MethodContext {
    const { config } = this.deps;
    return {
      tenantId: req.tenantId,
      ...(req.ip !== undefined ? { ip: req.ip } : {}),
      locale: req.locale,
      origin: req.origin,
      linkUrl: req.linkUrl,
      ...(req.codeOnly !== undefined ? { codeOnly: req.codeOnly } : {}),
      callbackUrl: req.callbackUrl,
      now: () => nowOf(this.deps),
      challenges: this.deps.challenges,
      passwords: this.deps.challenges,
      deliver: (d) => this.deliver(d),
      limit: (bucket, rate, key) => limitAttempt(this.deps, req, bucket, rate, key, nowOf(this.deps).getTime()),
      knownIdentity: async (provider, subject) => (await this.deps.users.identityOf(req.tenantId, provider, subject)) !== undefined,
      once: async (key, ttlMs) => {
        const count = await this.deps.cache().incr(`auth:once:${hmacHex(config.secret, key)}`, 1, ttlMs);
        return count === null || count === 1;
      },
      hmac: (value) => hmacHex(config.secret, value),
    };
  }

  /** The first step of a method: send a link or a code, or give a redirect URL. The method gets the visitor of the request. */
  async start(method: string, input: unknown, req: SignInRequest): Promise<StartResult> {
    const visitor = req.visitorCookie === undefined ? undefined : await this.deps.visitors.find(req.tenantId, req.visitorCookie);
    return this.deps.methods.method(method).start(input, { ...this.context(req), ...(visitor !== undefined ? { visitorId: visitor.id } : {}) });
  }

  /**
   * Checks the proof through the method, then finds or creates the user (merge on a verified
   * email when `auth.mergeVerifiedEmail` is on). A user with the second factor on gets a
   * challenge, unless the request comes from a trusted browser of that user or the method checked
   * the factor (`secondFactor: 'checked'`). A wrong credential writes `sign-in.failed` for the
   * user of the email, when there is one.
   */
  async signIn(method: string, input: unknown, req: SignInRequest): Promise<SignInOutcome> {
    const identity = await this.deps.methods
      .method(method)
      .verify(input, this.context(req))
      .catch(async (err: unknown) => {
        await this.failed(err, req, input, method);
        throw err;
      });
    assertFacts(method, identity.facts);
    // A function of the project runs before the transaction, so it never holds a second connection there.
    const handoff = identity.startParam === undefined ? undefined : await telegramHandoff(this.deps.config, req);
    const { user, how } = await this.deps.users.resolve(req.tenantId, identity, {
      mergeVerifiedEmail: this.deps.config.mergeVerifiedEmail,
      signUp: this.deps.config.signUp,
      created: (tx, made) => this.runCreatedHooks(tx, made, identity, req, handoff),
    });
    if (user.status !== 'active') throw authError(403, 'auth.user.blocked', 'This account is blocked');
    if (identity.secondFactor !== 'checked' && (await this.deps.factors.driver().enabled(user.id)) && !(await this.deps.totp.trusted(user.id, req.trustedCookie))) {
      return { kind: 'second-factor', challenge: this.challenge(req.tenantId, user.id, method, identity.facts), user, how };
    }
    return { kind: 'session', ...(await this.openSession(user, method, req, how)), user, how, ...(identity.facts !== undefined ? { facts: identity.facts } : {}) };
  }

  /** Runs each user-created hook in `tx`, the transaction that writes the new user, with the visitor of the sign-up. */
  private async runCreatedHooks(tx: Db, user: User, identity: VerifiedIdentity, req: SignInRequest, handoff: string | undefined): Promise<void> {
    const hooks = this.deps.userCreated?.list() ?? [];
    if (hooks.length === 0) return;
    const visitorId = await signUpVisitor(this.deps, tx, req, identity, handoff);
    const ctx = { tx, tenantId: req.tenantId, userId: user.id, visitorId, provider: identity.provider, place: req.place, now: nowOf(this.deps) };
    for (const hook of hooks) await hook.created(ctx);
  }

  /**
   * Writes `sign-in.failed` (or `locked` on a 429) for a known email of a refused sign-in. The
   * password method gives the address of a user name (`nameDomain`).
   */
  async failed(err: unknown, req: SignInRequest, input: unknown, method?: string): Promise<void> {
    if (!(err instanceof HttpError) || (err.code !== 'auth.credentials.invalid' && err.code !== 'auth.rate.limited')) return;
    const email = (input as { email?: unknown } | null)?.email;
    if (typeof email !== 'string') return;
    const driver = method === undefined ? undefined : this.deps.methods.method(method);
    const user = await this.deps.users.findByEmail(req.tenantId, driver instanceof PasswordMethod ? driver.addressOf(email) : email);
    if (user === undefined) return;
    const kind = err.code === 'auth.rate.limited' ? 'locked' : 'sign-in.failed';
    await this.deps.activity.record(this.deps.db, { tenantId: req.tenantId, kind, at: nowOf(this.deps), userId: user.id, place: req.place });
  }

  /**
   * Opens a session for a user in one transaction: the device of the request (when it has a device
   * key), the session (a live session of the same device ends as `replaced`), the `sign-in` event,
   * and `device.new` for a known user on a new device. A new user's first device sends nothing.
   * Then the visitor of the request joins the user. Writes the audit row `auth.sign-in`.
   */
  async openSession(user: User, method: string, req: OpenRequest, how: Resolution = 'found'): Promise<{ token: string; session: SessionInfo; device?: DeviceRow }> {
    const now = nowOf(this.deps);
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
          ...(req.audience !== undefined ? { audience: req.audience } : {}),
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
        await activity.emit(tx, deviceNew, { userId: user.id, deviceId: seen.device.id, place: req.place }, req.tenantId);
      }
      if (how === 'created') await activity.emit(tx, userCreated, { userId: user.id, tenantId: req.tenantId, how: method }, req.tenantId);
      await activity.emit(tx, signedIn, { userId: user.id, sessionId: created.session.id, deviceId, method, newDevice }, req.tenantId);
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

  /** A signed second-factor challenge: tenant, user, method, expiry and the facts of the method. */
  challenge(tenantId: string, userId: string, method: string, facts?: MethodFacts): string {
    const expires = nowOf(this.deps).getTime() + this.deps.config.totp.challengeMs;
    return signValue(this.deps.config.secret, ['2fa', tenantId, userId, method, String(expires), randomToken(8), encodeFacts(facts)].join('~'));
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
    const [tag, tenantId, userId, method, expires, , carried] = value?.split('~') ?? [];
    if (tag !== '2fa' || tenantId !== req.tenantId || userId === undefined || method === undefined || Number(expires) <= nowOf(this.deps).getTime()) {
      throw authError(401, 'auth.challenge.invalid', 'The second-factor step has expired. Sign in again');
    }
    const record = (kind: 'locked' | 'sign-in.failed' | 'recovery.used') =>
      this.deps.activity.record(this.deps.db, { tenantId, kind, at: nowOf(this.deps), userId, place: req.place });
    await limitAttempt(this.deps, { tenantId, ip: req.ip }, 'totp.user', '5/5m', userId, nowOf(this.deps).getTime()).catch(async (err: unknown) => {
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
    const facts = decodeFacts(carried);
    return { kind: 'session', ...opened, user, how: 'found', ...(facts !== undefined ? { facts } : {}), ...(trusted !== undefined ? { trusted } : {}) };
  }

  /** Sends a magic link, an email code or both through `mail`: the configured template, or a plain message. */
  async deliver(d: Delivery): Promise<void> {
    const minutes = Math.max(1, Math.round((d.expiresAt.getTime() - nowOf(this.deps).getTime()) / 60_000));
    const { template, subject, text, vars } = messageFor(d, minutes, this.deps.config.mail);
    await this.deps.mail().send(template === undefined ? { to: d.to, subject, text } : { template, locale: d.locale, vars, to: d.to });
  }
}

/** The template of a delivery with its vars, and the plain message without a template. */
function messageFor(d: Delivery, minutes: number, mail: AuthConfig['mail']): { template: string | undefined; subject: string; text: string; vars: Record<string, unknown> } {
  if (d.kind === 'magic-link') {
    return {
      template: mail.magicLinkTemplate,
      vars: { url: d.url, minutes },
      subject: 'Your sign-in link',
      text: `Open this link to sign in:\n\n${d.url}\n\nThe link works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email.`,
    };
  }
  const subject = `Your sign-in code: ${d.code}`;
  if (d.url === undefined) {
    return {
      template: mail.emailOtpTemplate,
      vars: { code: d.code, minutes },
      subject,
      text: `Your sign-in code is ${d.code}.\n\nIt expires in ${minutes} minutes. If you did not ask for it, ignore this email.`,
    };
  }
  return {
    template: mail.emailCodeLinkTemplate,
    vars: { code: d.code, url: d.url, minutes },
    subject,
    text: `Your sign-in code is ${d.code}.\n\nOr open this link to sign in:\n\n${d.url}\n\nUse one of them: the other then stops. Both expire in ${minutes} minutes. If you did not ask for them, ignore this email.`,
  };
}

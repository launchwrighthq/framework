// The account part of `AuthService`: the second factor of a signed-in user, its recovery codes,
// and impersonation.
import { HttpError } from '@launchwrighthq/http';
import type { Actor } from '@launchwrighthq/kernel';
import type { Place } from '../schema/index.mts';
import { DEFAULT_AUDIENCE } from './audiences.mts';
import type { AuthDeps } from './auth.mts';
import { nowOf } from './auth-sign-in.mts';
import { authError } from './errors.mts';
import { limitAttempt } from './rate.mts';
import type { SessionActor, SessionInfo } from './sessions.mts';

/** The leaf that lets an actor start an impersonation. */
export const IMPERSONATE_PERMISSION = 'auth.impersonate';

/** The second factor and the impersonation of signed-in users. */
export class AuthAccount {
  constructor(private readonly deps: AuthDeps) {}

  /**
   * True when the user needs the second factor and has none on. The user needs it when the
   * audience of the session has `totpRequired`, or when the user holds a role of
   * `auth.totp.requiredFor`. The session guard then allows only the enrollment routes. `roles`
   * reads the roles of the actor, so a request reads them once for this check and its permission guard.
   */
  async secondFactorMissing(actor: SessionActor, roles?: () => Promise<ReadonlyArray<{ slug: string }>>): Promise<boolean> {
    if (actor.kind === 'impersonation') return false;
    if (this.deps.sessions.audience(actor.audience ?? DEFAULT_AUDIENCE)?.totpRequired !== true) {
      const required = this.deps.config.totp.requiredFor;
      if (required.length === 0) return false;
      const held = roles === undefined ? await this.deps.rbac.rolesOf(actor.userId, actor.tenantId) : await roles();
      if (!held.some((r) => required.includes(r.slug))) return false;
    }
    return !(await this.deps.factors.driver().enabled(actor.userId));
  }

  /**
   * Counts one step-up attempt of the actor in the bucket `step-up.user` (policy
   * `auth.step-up.user`, else `auth.sign-in.user`). Past `rate` it writes `locked` and throws 429
   * `auth.rate.limited` with `Retry-After`.
   */
  async limitStepUp(actor: SessionActor, place: Place, rate: string): Promise<void> {
    await limitAttempt(this.deps, { tenantId: actor.tenantId, ip: place.ip }, 'step-up.user', rate, actor.userId, nowOf(this.deps).getTime()).catch(async (err: unknown) => {
      if (!(err instanceof HttpError) || err.status !== 429) throw err;
      await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'locked', at: nowOf(this.deps), userId: actor.userId, sessionId: actor.sessionId, place });
      throw err;
    });
  }

  /** Confirms a TOTP enrollment and writes `totp.on`. Gives the recovery codes once. */
  async confirmTotp(actor: SessionActor, code: string): Promise<string[]> {
    const codes = await this.deps.totp.confirm(actor, code);
    await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'totp.on', at: nowOf(this.deps), userId: actor.userId, sessionId: actor.sessionId });
    return codes;
  }

  /** Turns TOTP off and writes `totp.off`. The route asks for the step-up first. */
  async disableTotp(actor: SessionActor): Promise<void> {
    await this.deps.totp.disable(actor);
    await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'totp.off', at: nowOf(this.deps), userId: actor.userId, sessionId: actor.sessionId });
  }

  /**
   * Starts an impersonation of `userId` by `actor`. The actor needs
   * `auth.impersonate`, must not be in an impersonation already, and must hold every leaf of the
   * target in each scope where the target holds one (global roles and every tenant, rule of
   * `SessionService.leavesBeyond`), so an impersonation never gives more rights. The new session
   * has kind `impersonation`, the idle TTL `auth.impersonation.idleMs`, the banner flag, the
   * audience of the actor's session, and the real user in `impersonator_id`. Writes the audit row
   * `auth.impersonate.start` as the real user.
   */
  async impersonate(actor: Actor & { kind?: string; audience?: string | undefined }, userId: string, place: Place): Promise<{ token: string; session: SessionInfo }> {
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
      ...(actor.audience !== undefined ? { audience: actor.audience } : {}),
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
    await limitAttempt(this.deps, { tenantId: actor.tenantId }, 'totp.user', '5/5m', actor.userId, nowOf(this.deps).getTime());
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
}

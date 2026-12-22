// The password and invite part of `AuthService`: set a password, reset it by link, and invite a
// user with a role.
import { ACTOR_VIAS, type Actor, type ActorVia } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';
import { hashPassword, PasswordMethod } from '../drivers/method/password.mts';
import type { AuthDeps, SignInRequest } from './auth.mts';
import { nowOf } from './auth-sign-in.mts';
import { normalEmail } from './crypto.mts';
import { authError } from './errors.mts';
import type { LinkTokenRow } from './link-tokens.mts';
import { limitAttempt } from './rate.mts';
import type { SessionActor } from './sessions.mts';

/** The inviter of an invite token, with the channel that `invite` stored. An unknown channel counts as `session`. */
function inviterOf(row: LinkTokenRow, tenantId: string): Actor {
  const stored = row.continuation?.inviterVia;
  const via = ACTOR_VIAS.find((v) => v === stored) ?? ('session' satisfies ActorVia);
  return { userId: row.userId ?? '', tenantId, via };
}

/** Passwords, password resets and invites. */
export class AuthPasswords {
  constructor(private readonly deps: AuthDeps) {}

  /** The reset settings, or 404 `auth.password-reset.off` for `passwordReset: false`. */
  passwordReset(): Exclude<AuthConfig['passwordReset'], false> {
    const reset = this.deps.config.passwordReset;
    if (reset === false) throw authError(404, 'auth.password-reset.off', 'Password reset is off');
    return reset;
  }

  /** The `password` method with its hash settings, or 500 `auth.password.method` when a project replaced it. */
  passwordMethod(): PasswordMethod {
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
    await this.deps.activity.record(this.deps.db, { tenantId: actor.tenantId, kind: 'password.changed', at: nowOf(this.deps), userId });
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
    await limitAttempt(this.deps, req, 'password-reset.email', reset.perEmail, address, nowOf(this.deps).getTime());
    const user = await this.deps.users.findByEmail(req.tenantId, address);
    if (user === undefined || user.status !== 'active') return;
    const { token, row } = await this.deps.linkTokens.mint({ tenantId: req.tenantId, kind: 'password-reset', userId: user.id, intent: 'reset' });
    const url = (reset.url ?? `${req.origin}/reset-password?token={token}`).replace('{token}', token);
    const minutes = Math.max(1, Math.round((row.expiresAt.getTime() - nowOf(this.deps).getTime()) / 60_000));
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
   * `password-reset`. A spent, expired or unknown link gives 410 `auth.reset.invalid`. When the
   * account cannot take the password identity of its email, the 409 of `UserRepository.link` comes
   * before the spend, so the link still works after an operator frees the identity.
   */
  async confirmPasswordReset(tenantId: string, token: string, password: string): Promise<{ userId: string }> {
    this.passwordReset();
    const method = this.passwordMethod();
    if (password.length < method.config.minLength || password.length > 1024) {
      throw authError(400, 'auth.password.length', `A password has ${method.config.minLength} to 1024 characters`);
    }
    const peek = await this.deps.linkTokens.peek(tenantId, token, 'password-reset');
    const holder = peek?.userId == null ? undefined : await this.deps.users.find(tenantId, peek.userId);
    if (holder?.email != null) await this.deps.users.assertLinkable(tenantId, holder.id, { provider: 'password', subject: holder.email });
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
  async assertInviterHolds(inviter: Actor, roleId: string): Promise<void> {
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
}

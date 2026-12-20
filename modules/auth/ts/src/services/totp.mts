// The second factor: TOTP with a sealed secret, recovery codes, trusted browsers.
import { and, eq, gt, isNull, lt, or } from 'drizzle-orm';
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import type { SealedBox } from '@launchwrighthq/secrets';
import { type Place, recoveryCodes, totp, trustedBrowsers } from '../schema/index.mts';
import { randomToken, sha256Hex, signValue, verifySigned } from './crypto.mts';
import { authError } from './errors.mts';
import { matchTotp, newRecoveryCode, newTotpSecret, normalRecoveryCode, otpauthUri, RECOVERY_CODE_COUNT, recoveryCodeHash } from './otp.mts';

export interface TotpSettings {
  issuer: string;
  trustMs: number;
  /** The key of the trusted-browser cookie signature. */
  secret: string;
}

export interface Enrollment {
  /** Base32. Show it once, with the URI as a QR code. */
  secret: string;
  uri: string;
}

/** The AAD template of a sealed TOTP secret; `{id}` is the user id. `lw secrets reseal --aad` takes the same form. */
export const TOTP_AAD_TEMPLATE = 'auth_totp:{id}';

const aad = (userId: string): string => TOTP_AAD_TEMPLATE.replaceAll('{id}', userId);

export class TotpService {
  constructor(
    protected readonly db: Db,
    readonly settings: TotpSettings,
    protected readonly deps: { box: () => SealedBox; audit: AuditLog; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** True when the user has a confirmed TOTP secret, so sign-in needs a second factor. */
  async enabled(userId: string): Promise<boolean> {
    const [row] = await this.db.select({ confirmedAt: totp.confirmedAt }).from(totp).where(eq(totp.userId, userId)).limit(1);
    return row?.confirmedAt != null;
  }

  /**
   * Starts an enrollment for the actor: a new sealed secret, not yet confirmed. A confirmed
   * secret gives 409 `auth.totp.enrolled`. `account` is the label in the app, such as the email.
   */
  async enroll(actor: Actor, account: string, opts: WriteOptions = {}): Promise<Enrollment> {
    if (opts.tx) return withTx(this, opts.tx).enroll(actor, account);
    if (await this.enabled(actor.userId)) throw authError(409, 'auth.totp.enrolled', 'TOTP is on already');
    const secret = newTotpSecret();
    const sealed = this.deps.box().seal(secret, aad(actor.userId));
    await this.db
      .insert(totp)
      .values({ userId: actor.userId, secret: sealed, confirmedAt: null, lastStep: null })
      .onConflictDoUpdate({ target: totp.userId, set: { secret: sealed, confirmedAt: null, lastStep: null } });
    return { secret, uri: otpauthUri(secret, this.settings.issuer, account) };
  }

  /**
   * Confirms an enrollment with the first good code and gives 10 new recovery codes, shown once.
   * A wrong code gives 401 `auth.totp.invalid`. Writes the audit row `auth.totp.enable`.
   */
  async confirm(actor: Actor, code: string, opts: WriteOptions = {}): Promise<string[]> {
    if (opts.tx) return withTx(this, opts.tx).confirm(actor, code);
    const [row] = await this.db.select().from(totp).where(eq(totp.userId, actor.userId)).limit(1);
    if (row === undefined || row.confirmedAt !== null) throw authError(409, 'auth.totp.state', 'There is no TOTP enrollment to confirm');
    if (!(await this.consume(actor.userId, code))) throw authError(401, 'auth.totp.invalid', 'The code is not valid');
    await this.db.update(totp).set({ confirmedAt: this.now() }).where(eq(totp.userId, actor.userId));
    const codes = await this.newRecoveryCodes(actor.userId);
    await this.deps.audit.record({
      actor,
      action: 'auth.totp.enable',
      entity: 'user',
      entityId: actor.userId,
      before: { totp: false },
      after: { totp: true },
      tenantId: actor.tenantId,
    }, { tx: this.db });
    return codes;
  }

  /** Turns TOTP off and removes the recovery codes and trusted browsers. Writes `auth.totp.disable`. */
  async disable(actor: Actor, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).disable(actor);
    await this.db.transaction(async (tx) => {
      await tx.delete(totp).where(eq(totp.userId, actor.userId));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, actor.userId));
      await tx.delete(trustedBrowsers).where(eq(trustedBrowsers.userId, actor.userId));
    });
    await this.deps.audit.record({
      actor,
      action: 'auth.totp.disable',
      entity: 'user',
      entityId: actor.userId,
      before: { totp: true },
      after: { totp: false },
      tenantId: actor.tenantId,
    }, { tx: this.db });
  }

  /**
   * True when `code` matches a step after the last used one. The step is stored in one
   * conditional update, so the same code never passes twice, also in parallel.
   */
  async consume(userId: string, code: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).consume(userId, code);
    const [row] = await this.db.select().from(totp).where(eq(totp.userId, userId)).limit(1);
    if (row === undefined) return false;
    const secret = this.deps.box().open(row.secret, aad(userId));
    const step = matchTotp(secret, code.trim(), this.now().getTime(), row.lastStep);
    if (step === null) return false;
    const done = await this.db
      .update(totp)
      .set({ lastStep: step })
      .where(and(eq(totp.userId, userId), or(isNull(totp.lastStep), lt(totp.lastStep, step))))
      .returning({ userId: totp.userId });
    return done.length === 1;
  }

  /** Replaces the recovery codes of a user with 10 new ones. Only their hashes are stored. */
  async newRecoveryCodes(userId: string, opts: WriteOptions = {}): Promise<string[]> {
    if (opts.tx) return withTx(this, opts.tx).newRecoveryCodes(userId);
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => newRecoveryCode());
    await this.db.transaction(async (tx) => {
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
      await tx.insert(recoveryCodes).values(codes.map((c) => ({ userId, codeHash: recoveryCodeHash(normalRecoveryCode(c) as string) })));
    });
    return codes;
  }

  /** True when the code is an unused recovery code of the user. It is used up in the same statement. */
  async useRecoveryCode(userId: string, code: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).useRecoveryCode(userId, code);
    const normal = normalRecoveryCode(code);
    if (normal === null) return false;
    const done = await this.db
      .update(recoveryCodes)
      .set({ usedAt: this.now() })
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.codeHash, recoveryCodeHash(normal)), isNull(recoveryCodes.usedAt)))
      .returning({ id: recoveryCodes.id });
    return done.length === 1;
  }

  /** Marks this browser as trusted for `trustMs`. Gives the signed cookie value and its expiry. */
  async trust(userId: string, place: Place, deviceId?: string, opts: WriteOptions = {}): Promise<{ value: string; expiresAt: Date }> {
    if (opts.tx) return withTx(this, opts.tx).trust(userId, place, deviceId);
    const token = randomToken(32);
    const expiresAt = new Date(this.now().getTime() + this.settings.trustMs);
    await this.db.insert(trustedBrowsers).values({ userId, tokenHash: sha256Hex(token), place, deviceId: deviceId ?? null, expiresAt });
    return { value: signValue(this.settings.secret, token), expiresAt };
  }

  /** True when the signed cookie value is a live trusted browser of this user. */
  async trusted(userId: string, cookie: string | undefined): Promise<boolean> {
    if (cookie === undefined) return false;
    const token = verifySigned(this.settings.secret, cookie);
    if (token === null) return false;
    const [row] = await this.db
      .select({ id: trustedBrowsers.id })
      .from(trustedBrowsers)
      .where(
        and(
          eq(trustedBrowsers.userId, userId),
          eq(trustedBrowsers.tokenHash, sha256Hex(token)),
          isNull(trustedBrowsers.revokedAt),
          gt(trustedBrowsers.expiresAt, this.now()),
        ),
      )
      .limit(1);
    return row !== undefined;
  }
}

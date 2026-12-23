// The challenge rows of `magic-link` and `email-otp`, and the password hashes, on the database.
import { and, desc, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { safeEqual } from '@launchwrighthq/kernel';
import type { ChallengeOptions, ChallengeStore, CodeUse, LinkUse, PasswordStore } from '../drivers/method/contract.mts';
import { emailCodes, identities, magicLinks } from '../schema/index.mts';

/** True when the visitor asked for a code or a link for `email` that has not expired. A used or a replaced one counts too. */
export async function askedForCode(db: Db, tenantId: string, email: string, visitorId: string): Promise<boolean> {
  const mine = (t: typeof emailCodes | typeof magicLinks) => and(eq(t.tenantId, tenantId), eq(t.email, email), eq(t.visitorId, visitorId), gt(t.expiresAt, sql`now()`));
  const [code] = await db.select({ id: emailCodes.id }).from(emailCodes).where(mine(emailCodes)).limit(1);
  if (code !== undefined) return true;
  const [link] = await db.select({ id: magicLinks.id }).from(magicLinks).where(mine(magicLinks)).limit(1);
  return link !== undefined;
}

/** A link that was used now: its email, and the visitor that asked for it. */
type Spent = { email: string; visitorId: string | null };

export class DbChallengeStore implements ChallengeStore, PasswordStore {
  constructor(private readonly db: Db) {}

  async saveLink(tenantId: string, email: string, tokenHash: string, expiresAt: Date, opts: WriteOptions & ChallengeOptions = {}): Promise<void> {
    const { tx, visitorId } = opts;
    if (tx) return withTx(this, tx).saveLink(tenantId, email, tokenHash, expiresAt, { visitorId });
    await this.db.insert(magicLinks).values({ tenantId, email, tokenHash, expiresAt, visitorId: visitorId ?? null });
  }

  async useLink(tenantId: string, tokenHash: string, now: Date, opts: WriteOptions = {}): Promise<LinkUse> {
    if (opts.tx) return withTx(this, opts.tx).useLink(tenantId, tokenHash, now);
    const where = and(eq(magicLinks.tenantId, tenantId), eq(magicLinks.tokenHash, tokenHash));
    // One statement, so two clicks never both pass.
    const spend = async (db: Db): Promise<Spent | undefined> => {
      const [used] = await db
        .update(magicLinks)
        .set({ usedAt: now })
        .where(and(where, isNull(magicLinks.usedAt), gt(magicLinks.expiresAt, now)))
        .returning({ email: magicLinks.email, visitorId: magicLinks.visitorId });
      return used;
    };
    const [link] = await this.db.select({ challengeId: magicLinks.challengeId }).from(magicLinks).where(where).limit(1);
    if (link === undefined) return { ok: false, reason: 'unknown' };
    const used = link.challengeId === null ? await spend(this.db) : await this.spendWithCode(tenantId, link.challengeId, now, spend);
    if (used !== undefined) return { ok: true, ...used };
    const [row] = await this.db.select({ usedAt: magicLinks.usedAt }).from(magicLinks).where(where).limit(1);
    if (row === undefined) return { ok: false, reason: 'unknown' };
    return { ok: false, reason: row.usedAt !== null ? 'used' : 'expired' };
  }

  /**
   * Runs `spend` for the link of a code, then closes the code. The row of the code is the lock of
   * the pair: `useCode` takes it first too, so a parallel code and link never both pass or deadlock.
   */
  private spendWithCode(tenantId: string, codeId: string, now: Date, spend: (tx: Db) => Promise<Spent | undefined>): Promise<Spent | undefined> {
    const code = and(eq(emailCodes.tenantId, tenantId), eq(emailCodes.id, codeId));
    return this.db.transaction(async (tx) => {
      await tx.select({ id: emailCodes.id }).from(emailCodes).where(code).for('update');
      const used = await spend(tx);
      if (used !== undefined) await tx.update(emailCodes).set({ usedAt: now }).where(and(code, isNull(emailCodes.usedAt)));
      return used;
    });
  }

  async saveCode(tenantId: string, email: string, codeHash: string, expiresAt: Date, opts: WriteOptions & ChallengeOptions & { linkHash?: string } = {}): Promise<void> {
    const { tx: outer, linkHash, visitorId } = opts;
    if (outer) return withTx(this, outer).saveCode(tenantId, email, codeHash, expiresAt, { visitorId, ...(linkHash === undefined ? {} : { linkHash }) });
    await this.db.transaction(async (tx) => {
      // Two starts at once do not see the new row of each other, so the second waits for the first.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`auth.email_code:${tenantId}:${email}`}, 0))`);
      await tx
        .update(emailCodes)
        .set({ usedAt: sql`now()` })
        .where(and(eq(emailCodes.tenantId, tenantId), eq(emailCodes.email, email), isNull(emailCodes.usedAt)));
      await tx
        .update(magicLinks)
        .set({ usedAt: sql`now()` })
        .where(and(eq(magicLinks.tenantId, tenantId), eq(magicLinks.email, email), isNotNull(magicLinks.challengeId), isNull(magicLinks.usedAt)));
      const asked = { tenantId, email, expiresAt, visitorId: visitorId ?? null };
      const [code] = await tx.insert(emailCodes).values({ ...asked, codeHash }).returning({ id: emailCodes.id });
      if (linkHash !== undefined && code !== undefined) await tx.insert(magicLinks).values({ ...asked, tokenHash: linkHash, challengeId: code.id });
    });
  }

  async useCode(tenantId: string, email: string, codeHash: string, now: Date, maxAttempts: number, opts: WriteOptions = {}): Promise<CodeUse> {
    if (opts.tx) return withTx(this, opts.tx).useCode(tenantId, email, codeHash, now, maxAttempts);
    const open = and(eq(emailCodes.tenantId, tenantId), eq(emailCodes.email, email), isNull(emailCodes.usedAt));
    const [latest] = await this.db
      .select({ id: emailCodes.id, expiresAt: emailCodes.expiresAt, attempts: emailCodes.attempts })
      .from(emailCodes)
      .where(open)
      .orderBy(desc(emailCodes.createdAt))
      .limit(1);
    if (latest === undefined) return { ok: false, reason: 'none' };
    if (latest.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };
    // Count the attempt first. A burst of guesses cannot pass `maxAttempts`.
    const [counted] = await this.db
      .update(emailCodes)
      .set({ attempts: sql`${emailCodes.attempts} + 1` })
      .where(and(eq(emailCodes.id, latest.id), isNull(emailCodes.usedAt), lt(emailCodes.attempts, maxAttempts)))
      .returning({ codeHash: emailCodes.codeHash, attempts: emailCodes.attempts });
    if (counted === undefined) return { ok: false, reason: 'locked' };
    if (safeEqual(counted.codeHash, codeHash)) {
      return this.db.transaction(async (tx) => {
        const [done] = await tx
          .update(emailCodes)
          .set({ usedAt: now })
          .where(and(eq(emailCodes.id, latest.id), isNull(emailCodes.usedAt)))
          .returning({ visitorId: emailCodes.visitorId });
        if (done === undefined) return { ok: false, reason: 'none' } as const;
        await tx
          .update(magicLinks)
          .set({ usedAt: now })
          .where(and(eq(magicLinks.tenantId, tenantId), eq(magicLinks.email, email), eq(magicLinks.challengeId, latest.id), isNull(magicLinks.usedAt)));
        return { ok: true, visitorId: done.visitorId } as const;
      });
    }
    if (counted.attempts >= maxAttempts) {
      await this.db.update(emailCodes).set({ usedAt: now }).where(eq(emailCodes.id, latest.id));
      return { ok: false, reason: 'locked' };
    }
    return { ok: false, reason: 'wrong' };
  }

  async hashOf(tenantId: string, email: string): Promise<string | null> {
    const [row] = await this.db
      .select({ secret: identities.secret })
      .from(identities)
      .where(and(eq(identities.tenantId, tenantId), eq(identities.provider, 'password'), eq(identities.subject, email)))
      .limit(1);
    return row?.secret ?? null;
  }

  async rehash(tenantId: string, email: string, hash: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).rehash(tenantId, email, hash);
    await this.db
      .update(identities)
      .set({ secret: hash })
      .where(and(eq(identities.tenantId, tenantId), eq(identities.provider, 'password'), eq(identities.subject, email)));
  }
}

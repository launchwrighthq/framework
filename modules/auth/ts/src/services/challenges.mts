// The challenge rows of `magic-link` and `email-otp`, and the password hashes, on the database.
import { and, desc, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { safeEqual } from '@launchwrighthq/kernel';
import type { ChallengeStore, CodeUse, LinkUse, PasswordStore } from '../drivers/method/contract.mts';
import { emailCodes, identities, magicLinks } from '../schema/index.mts';

export class DbChallengeStore implements ChallengeStore, PasswordStore {
  constructor(private readonly db: Db) {}

  async saveLink(tenantId: string, email: string, tokenHash: string, expiresAt: Date, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).saveLink(tenantId, email, tokenHash, expiresAt);
    await this.db.insert(magicLinks).values({ tenantId, email, tokenHash, expiresAt });
  }

  async useLink(tenantId: string, tokenHash: string, now: Date, opts: WriteOptions = {}): Promise<LinkUse> {
    if (opts.tx) return withTx(this, opts.tx).useLink(tenantId, tokenHash, now);
    const where = and(eq(magicLinks.tenantId, tenantId), eq(magicLinks.tokenHash, tokenHash));
    // One statement, so two clicks never both pass.
    const spend = async (db: Db): Promise<string | undefined> => {
      const [used] = await db
        .update(magicLinks)
        .set({ usedAt: now })
        .where(and(where, isNull(magicLinks.usedAt), gt(magicLinks.expiresAt, now)))
        .returning({ email: magicLinks.email });
      return used?.email;
    };
    const [link] = await this.db.select({ challengeId: magicLinks.challengeId }).from(magicLinks).where(where).limit(1);
    if (link === undefined) return { ok: false, reason: 'unknown' };
    const email = link.challengeId === null ? await spend(this.db) : await this.spendWithCode(tenantId, link.challengeId, now, spend);
    if (email !== undefined) return { ok: true, email };
    const [row] = await this.db.select({ usedAt: magicLinks.usedAt }).from(magicLinks).where(where).limit(1);
    if (row === undefined) return { ok: false, reason: 'unknown' };
    return { ok: false, reason: row.usedAt !== null ? 'used' : 'expired' };
  }

  /**
   * Runs `spend` for the link of a code, then closes the code. The row of the code is the lock of
   * the pair: `useCode` takes it first too, so a parallel code and link never both pass or deadlock.
   */
  private spendWithCode(tenantId: string, codeId: string, now: Date, spend: (tx: Db) => Promise<string | undefined>): Promise<string | undefined> {
    const code = and(eq(emailCodes.tenantId, tenantId), eq(emailCodes.id, codeId));
    return this.db.transaction(async (tx) => {
      await tx.select({ id: emailCodes.id }).from(emailCodes).where(code).for('update');
      const email = await spend(tx);
      if (email !== undefined) await tx.update(emailCodes).set({ usedAt: now }).where(and(code, isNull(emailCodes.usedAt)));
      return email;
    });
  }

  async saveCode(tenantId: string, email: string, codeHash: string, expiresAt: Date, opts: WriteOptions & { linkHash?: string } = {}): Promise<void> {
    const { tx: outer, linkHash } = opts;
    if (outer) return withTx(this, outer).saveCode(tenantId, email, codeHash, expiresAt, linkHash === undefined ? {} : { linkHash });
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
      const [code] = await tx.insert(emailCodes).values({ tenantId, email, codeHash, expiresAt }).returning({ id: emailCodes.id });
      if (linkHash !== undefined && code !== undefined) await tx.insert(magicLinks).values({ tenantId, email, tokenHash: linkHash, challengeId: code.id, expiresAt });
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
    if (latest === undefined) return 'none';
    if (latest.expiresAt.getTime() <= now.getTime()) return 'expired';
    // Count the attempt first. A burst of guesses cannot pass `maxAttempts`.
    const [counted] = await this.db
      .update(emailCodes)
      .set({ attempts: sql`${emailCodes.attempts} + 1` })
      .where(and(eq(emailCodes.id, latest.id), isNull(emailCodes.usedAt), lt(emailCodes.attempts, maxAttempts)))
      .returning({ codeHash: emailCodes.codeHash, attempts: emailCodes.attempts });
    if (counted === undefined) return 'locked';
    if (safeEqual(counted.codeHash, codeHash)) {
      return this.db.transaction(async (tx) => {
        const done = await tx
          .update(emailCodes)
          .set({ usedAt: now })
          .where(and(eq(emailCodes.id, latest.id), isNull(emailCodes.usedAt)))
          .returning({ id: emailCodes.id });
        if (done.length !== 1) return 'none';
        await tx
          .update(magicLinks)
          .set({ usedAt: now })
          .where(and(eq(magicLinks.tenantId, tenantId), eq(magicLinks.email, email), eq(magicLinks.challengeId, latest.id), isNull(magicLinks.usedAt)));
        return 'ok';
      });
    }
    if (counted.attempts >= maxAttempts) {
      await this.db.update(emailCodes).set({ usedAt: now }).where(eq(emailCodes.id, latest.id));
      return 'locked';
    }
    return 'wrong';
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

// The challenge rows of `magic-link` and `email-otp`, and the password hashes, on the database.
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '@launchwrighthq/db';
import { safeEqual } from '@launchwrighthq/kernel';
import type { ChallengeStore, CodeUse, LinkUse, PasswordStore } from '../drivers/method/contract.mts';
import { emailCodes, identities, magicLinks } from '../schema/index.mts';

export class DbChallengeStore implements ChallengeStore, PasswordStore {
  constructor(private readonly db: Db) {}

  async saveLink(tenantId: string, email: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.db.insert(magicLinks).values({ tenantId, email, tokenHash, expiresAt });
  }

  async useLink(tenantId: string, tokenHash: string, now: Date): Promise<LinkUse> {
    const where = and(eq(magicLinks.tenantId, tenantId), eq(magicLinks.tokenHash, tokenHash));
    // One statement, so two clicks never both pass.
    const used = await this.db
      .update(magicLinks)
      .set({ usedAt: now })
      .where(and(where, isNull(magicLinks.usedAt), gt(magicLinks.expiresAt, now)))
      .returning({ email: magicLinks.email });
    const first = used[0];
    if (first !== undefined) return { ok: true, email: first.email };
    const [row] = await this.db.select({ usedAt: magicLinks.usedAt }).from(magicLinks).where(where).limit(1);
    if (row === undefined) return { ok: false, reason: 'unknown' };
    return { ok: false, reason: row.usedAt !== null ? 'used' : 'expired' };
  }

  async saveCode(tenantId: string, email: string, codeHash: string, expiresAt: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(emailCodes)
        .set({ usedAt: sql`now()` })
        .where(and(eq(emailCodes.tenantId, tenantId), eq(emailCodes.email, email), isNull(emailCodes.usedAt)));
      await tx.insert(emailCodes).values({ tenantId, email, codeHash, expiresAt });
    });
  }

  async useCode(tenantId: string, email: string, codeHash: string, now: Date, maxAttempts: number): Promise<CodeUse> {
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
      const done = await this.db
        .update(emailCodes)
        .set({ usedAt: now })
        .where(and(eq(emailCodes.id, latest.id), isNull(emailCodes.usedAt)))
        .returning({ id: emailCodes.id });
      return done.length === 1 ? 'ok' : 'none';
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

  async rehash(tenantId: string, email: string, hash: string): Promise<void> {
    await this.db
      .update(identities)
      .set({ secret: hash })
      .where(and(eq(identities.tenantId, tenantId), eq(identities.provider, 'password'), eq(identities.subject, email)));
  }
}

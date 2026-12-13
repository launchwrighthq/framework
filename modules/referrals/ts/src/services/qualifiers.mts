// Qualifiers: the rule that confirms the pending claim of a user link. The sweep asks the
// qualifier of `referrals.qualifier` for each pending claim inside the claim window. The claim of
// a partner link waits for the confirm of the module that made the link.
import { sessions } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import type { ClaimRow } from '../schema.mts';
import type { Named } from './registry.mts';

/** What a qualifier reads. It writes nothing. */
export interface QualifierContext {
  db: Db;
  tenantId: string;
  claim: ClaimRow;
  now: Date;
}

export interface Qualifier extends Named {
  qualifies(ctx: QualifierContext): Promise<boolean>;
}

/** `signed_in`: the invitee has a session of its own. An impersonation session does not count. */
export const signedInQualifier: Qualifier = {
  name: 'signed_in',
  async qualifies(ctx) {
    const [row] = await ctx.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.tenantId, ctx.tenantId), eq(sessions.userId, ctx.claim.inviteeId), eq(sessions.kind, 'user')))
      .limit(1);
    return row !== undefined;
  },
};

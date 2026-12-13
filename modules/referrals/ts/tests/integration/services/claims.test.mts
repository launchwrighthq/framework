import { randomUUID } from 'node:crypto';
import { users } from '@launchwrighthq/auth';
import { describe, expect, it } from 'vitest';
import { claims } from '../../../src/index.mts';
import { insertVisitor, postgres, services, TENANT } from '../../support/postgres.mts';

const pg = await postgres();

/** A visitor that holds a referral of a new inviter. */
async function referredVisitor(): Promise<{ visitorId: string; inviterId: string }> {
  const s = services(pg.admin);
  const inviterId = randomUUID();
  const { token } = await s.links.getOrCreate(TENANT, inviterId);
  const visitorId = await insertVisitor(pg.admin);
  await s.capture.capture(TENANT, visitorId, { kind: 'web', url: `/?ref=${token}` });
  return { visitorId, inviterId };
}

describe('ClaimService.claimNewUser on Postgres', () => {
  it('commits the claim with the user that the same transaction creates', async () => {
    const { visitorId, inviterId } = await referredVisitor();
    const s = services(await pg.pool());
    const { user } = await s.users.resolve(TENANT, { provider: 'fake', subject: 'ada' }, {
      mergeVerifiedEmail: false,
      signUp: true,
      created: async (tx, made) => void (await s.claims.claimNewUser({ tx, tenantId: TENANT, userId: made.id, visitorId, place: {} })),
    });
    expect(await pg.admin.select({ inviterId: claims.inviterId, inviteeId: claims.inviteeId, state: claims.state }).from(claims)).toEqual([
      { inviterId, inviteeId: user.id, state: 'pending' },
    ]);
  });

  it('leaves no claim and no user when the transaction of the user rolls back', async () => {
    const { visitorId } = await referredVisitor();
    const s = services(await pg.pool());
    const signUp = s.users.resolve(TENANT, { provider: 'fake', subject: 'bob' }, {
      mergeVerifiedEmail: false,
      signUp: true,
      created: async (tx, made) => {
        await s.claims.claimNewUser({ tx, tenantId: TENANT, userId: made.id, visitorId, place: {} });
        throw new Error('a later hook refused the user');
      },
    });
    await expect(signUp).rejects.toThrow('a later hook refused the user');
    expect([await pg.admin.select().from(claims), await pg.admin.select().from(users)]).toEqual([[], []]);
  });
});

describe('ClaimService.claim on Postgres', () => {
  it('writes one claim for an invitee that four racing claims name', async () => {
    const inviteeId = randomUUID();
    const pools = await Promise.all(Array.from({ length: 4 }, () => pg.pool()));
    const tokens = await Promise.all(pools.map(async (db) => (await services(db).links.getOrCreate(TENANT, randomUUID())).token));
    const results = await Promise.all(pools.map((db, i) => services(db).claims.claim({ tenantId: TENANT, inviteeId, isNewUser: true, referral: { token: tokens[i] as string } })));
    expect(results.map((r) => r.outcome).sort()).toEqual(['already_claimed', 'already_claimed', 'already_claimed', 'pending']);
    expect(await pg.admin.select().from(claims)).toHaveLength(1);
  });
});

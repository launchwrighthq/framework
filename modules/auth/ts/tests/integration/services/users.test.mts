// Concurrent links and sign-ins of one identity on the test Postgres of lw test, each on its own pool.
// PGlite runs one transaction at a time, so the race needs this.
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { HttpError } from '@launchwrighthq/http';
import { afterAll, describe, expect, it } from 'vitest';
import { authTables, UserRepository } from '../../../src/index.mts';

const worker = await committedDb({ tables: authTables });
const open: Db[] = [];
afterAll(async () => {
  for (const db of open) await db.close();
});

async function repository(): Promise<UserRepository> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return new UserRepository(db);
}

const TENANT = DEFAULT_TENANT_ID;
const OPTIONS = { mergeVerifiedEmail: true, signUp: true };

describe('UserRepository on Postgres', () => {
  it('lets one of two parallel links of one identity win and answers 409 to the other', async () => {
    const [first, second] = [await repository(), await repository()];
    const ada = await first.create(TENANT, { displayName: 'Ada' });
    const ben = await first.create(TENANT, { displayName: 'Ben' });
    const identity = { provider: 'telegram', subject: '4242' };
    const links = await Promise.allSettled([first.link(TENANT, ada.id, identity), second.link(TENANT, ben.id, identity)]);
    const refused = links.flatMap((l) => (l.status === 'rejected' ? [l.reason as unknown] : []));
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(HttpError);
    expect(refused[0]).toMatchObject({ status: 409, code: 'auth.identity.taken' });
    const winner = links[0].status === 'fulfilled' ? ada.id : ben.id;
    expect((await first.identityOf(TENANT, 'telegram', '4242'))?.userId).toBe(winner);
  });

  it.each([
    ['no email', { provider: 'telegram', subject: '7' }],
    ['a verified email', { provider: 'email', subject: 'ada@example.com', email: 'ada@example.com', emailVerified: true }],
  ])('gives parallel first sign-ins of one identity with %s the same user', async (_, identity) => {
    const repositories = await Promise.all(Array.from({ length: 6 }, () => repository()));
    const signedIn = await Promise.all(repositories.map((users) => users.resolve(TENANT, identity, OPTIONS)));
    expect(new Set(signedIn.map((s) => s.user.id)).size).toBe(1);
    expect(signedIn.filter((s) => s.how === 'created')).toHaveLength(1);
    expect((await (repositories[0] as UserRepository).page(TENANT, {})).total).toBe(1);
  });
});

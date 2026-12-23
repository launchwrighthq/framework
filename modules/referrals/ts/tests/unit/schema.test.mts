// The SQL that a migration runs by hand on a database with claims.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, RELEASED_CLAIMS_SQL } from '../../src/schema.mts';
import { TENANT, type TestApp, testApp } from '../support/app.mts';

let t: TestApp;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

describe('RELEASED_CLAIMS_SQL', () => {
  it('starts the claim window again for the claims that a person released, and once only', async () => {
    const claim = (state: string, signals: string[]) => ({ tenantId: TENANT, inviterId: randomUUID(), inviteeId: randomUUID(), linkToken: 'r_0000000000', state, signals });
    await t.db.insert(claims).values([claim('pending', ['fresh_account']), claim('pending', []), claim('held', ['fresh_account'])]);
    const released = async () => (await t.db.select().from(claims)).filter((c) => c.releasedAt !== null).map((c) => [c.state, c.signals, c.releasedAt]);
    await t.db.execute(sql.raw(RELEASED_CLAIMS_SQL));
    const first = await released();
    expect(first).toEqual([['pending', ['fresh_account'], expect.any(Date)]]);
    await t.db.execute(sql.raw(RELEASED_CLAIMS_SQL));
    expect(await released()).toEqual(first);
  });
});

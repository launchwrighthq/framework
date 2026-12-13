import { describe, expect, it } from 'vitest';
import { claims, type Qualifier } from '../../../src/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { postgres, recordingBus, services } from '../../support/postgres.mts';

const pg = await postgres();

/** A qualifier that holds for every claim, so the race is only between the two sweeps. */
const always: Qualifier = { name: 'always', qualifies: async () => true };

describe('referrals sweep on Postgres', () => {
  it('confirms each claim once when two replicas sweep at the same time', async () => {
    for (let i = 0; i < 40; i += 1) await insertClaim(pg.admin);
    const bus = recordingBus();
    const [a, b] = [await pg.pool(), await pg.pool()];
    const counts = await Promise.all([services(a, { qualifier: always, events: bus }).claims.sweep(), services(b, { qualifier: always, events: bus }).claims.sweep()]);
    expect(counts[0] + counts[1]).toBe(40);
    expect(bus.names.filter((n) => n === 'referrals.confirmed')).toHaveLength(40);
    expect((await pg.admin.select({ state: claims.state }).from(claims)).every((r) => r.state === 'confirmed')).toBe(true);
  });
});

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { insertVisitor, postgres, services, TENANT } from '../../support/postgres.mts';

const pg = await postgres();

describe('CaptureService.capture on Postgres', () => {
  it('lets one of six racing arrivals hold the visitor and keeps it', async () => {
    const visitorId = await insertVisitor(pg.admin);
    const pools = await Promise.all(Array.from({ length: 6 }, () => pg.pool()));
    const tokens = await Promise.all(pools.map(async (db) => (await services(db).links.getOrCreate(TENANT, randomUUID())).token));
    const outcomes = await Promise.all(pools.map((db, i) => services(db).capture.capture(TENANT, visitorId, { kind: 'telegram', startParam: tokens[i] as string })));
    expect(outcomes.filter((o) => o === 'captured')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'taken')).toHaveLength(5);
    const held = await services(pg.admin).capture.held(TENANT, visitorId);
    expect(held?.token).toBe(tokens[outcomes.indexOf('captured')]);
  });
});

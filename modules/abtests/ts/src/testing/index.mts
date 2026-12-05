// @launchwrighthq/abtests/testing: factories for the tests of a project that runs A/B tests.
import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { abtestsEvents } from '../schema.mts';

export type AbtestEventRow = typeof abtestsEvents.$inferInsert;

/** One exposure row with plain defaults. Pass `userId` or `visitorId`. */
export function makeAbtestEvent(overrides: Partial<AbtestEventRow> & Pick<AbtestEventRow, 'tenantId' | 'test' | 'groupName'>): AbtestEventRow {
  return {
    exposureId: randomUUID(),
    kind: 'exposed',
    surface: 'web',
    at: new Date(Date.UTC(2026, 0, 1)),
    ...overrides,
  };
}

/** Writes rows of `makeAbtestEvent`, for example a results fixture. */
export async function insertAbtestEvents(db: Db, rows: ReadonlyArray<Parameters<typeof makeAbtestEvent>[0]>): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(abtestsEvents).values(rows.map(makeAbtestEvent));
}

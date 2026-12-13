// @launchwrighthq/audience/testing: factories for the tests of a project that runs the audience
// module, and the contract suite of the `search-console` driver kind.
import type { Db } from '@launchwrighthq/db';
import { audienceAcquisitions } from '../schema.mts';
import { NO_FACTS, type SourceInput } from '../services/classify.mts';

export type AcquisitionInsert = typeof audienceAcquisitions.$inferInsert;

/** One acquisition row with plain defaults: `direct`, created at the start of the year of the tests. */
export function makeAcquisition(overrides: Partial<AcquisitionInsert> & Pick<AcquisitionInsert, 'tenantId' | 'userId'>): AcquisitionInsert {
  return { source: 'direct', channel: 'direct', rule: 'direct', createdAt: new Date(Date.UTC(2026, 0, 1)), ...overrides };
}

/** Writes rows of `makeAcquisition`. */
export async function insertAcquisitions(db: Db, rows: ReadonlyArray<Parameters<typeof makeAcquisition>[0]>): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(audienceAcquisitions).values(rows.map(makeAcquisition));
}

/** A source input with no facts and `overrides`, for a classifier case. */
export function makeSourceInput(overrides: Partial<SourceInput> = {}): SourceInput {
  return { ...NO_FACTS, ...overrides };
}

export { SECRET_MARK, searchConsoleContract, type SearchConsoleContractKit, WINDOW } from './contract.mts';

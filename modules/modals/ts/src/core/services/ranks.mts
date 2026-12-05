// The rank table of a product. The client registers each candidate with its
// rank, and the console reads the same table, so the two cannot differ.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { MODAL_ID } from './wire.mts';

/**
 * Checks a rank table and gives it back frozen, with its literal type: write it `as const`. A
 * higher rank wins a moment. Throws `modals.rank.invalid` for an id that is not a modal id or a
 * rank that is not a finite number.
 */
export function defineModalRanks<const R extends Record<string, number>>(ranks: R): Readonly<R> {
  for (const [id, rank] of Object.entries(ranks)) {
    if (!MODAL_ID.test(id) || typeof rank !== 'number' || !Number.isFinite(rank)) {
      throw new LaunchwrightError('modals.rank.invalid', `Modal rank "${id}" must be a modal id with a finite number.`, { context: { id } });
    }
  }
  return Object.freeze({ ...ranks });
}

/** The rows of a rank table, highest rank first, then by id. The console draws them. */
export function rankRows(ranks: Readonly<Record<string, number>>): Array<{ modal: string; rank: number }> {
  return Object.entries(ranks)
    .map(([modal, rank]) => ({ modal, rank }))
    .sort((a, b) => b.rank - a.rank || a.modal.localeCompare(b.modal));
}

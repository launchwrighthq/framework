import type { ExperimentSummary } from '../types.mts';

/** What the pick names, or why the experiment stopped. */
export function pickText(e: ExperimentSummary): string {
  if (e.status === 'dropped') return e.reason ?? '';
  const picked = e.picked ?? [];
  if (picked.length === 0) return '';
  const names = picked.length === 1 ? `${picked[0]}: ${e.variants.find((v) => v.id === picked[0])?.name ?? ''}` : picked.join(', ');
  return e.status === 'shipped' && e.ref ? `${names}, shipped at ${e.ref}` : names;
}

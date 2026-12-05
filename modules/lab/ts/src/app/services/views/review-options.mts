import type { AnswerOption } from '../answers/AnswerChoices.tsx';
import { DEFAULT_LABELS } from '../answers/options.mts';
import type { ExperimentSummary, ReviewItem } from '../types.mts';

/**
 * The options for one review item. A pair answers `a` for the first side and `b` for the second.
 * A choice answers with the side: the variant id, or `A` or `B` in a blind question, which the
 * server maps back through `key.json`.
 */
export function reviewOptions(e: ExperimentSummary, item: ReviewItem): AnswerOption[] {
  const kind = e.ask?.kind;
  if (kind === 'pair') return item.sides.slice(0, 2).map((s, i) => ({ value: i === 0 ? 'a' : 'b', label: s.side }));
  if (kind === 'label') return (e.ask?.labels ?? DEFAULT_LABELS).map((label) => ({ value: label, label }));
  if (kind === 'choice') return item.sides.map((s) => ({ value: s.side, label: s.side }));
  return [];
}

/** The rows of the results table: the labels for `label`, else the variant ids. */
export function resultKeys(e: ExperimentSummary): string[] {
  if (e.ask?.kind === 'label') return e.ask.labels ?? DEFAULT_LABELS;
  return e.variants.map((v) => v.id);
}

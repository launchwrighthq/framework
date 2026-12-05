import type { AnswerResults, ExperimentSummary } from '../types.mts';
import type { AnswerOption } from './AnswerChoices.tsx';
import { blindOrder } from './blind-order.mts';
import { resultText } from './result-text.mts';

export const DEFAULT_LABELS = ['good', 'redo'];

/**
 * The options of the answer controls for the panel. A blind question hides the variant names: a
 * choice shows the variants as "Variant 1", "Variant 2" in an order seeded by the person, and a
 * pair shows A and B.
 */
export function answerOptions(e: ExperimentSummary, results: AnswerResults | null, person: string): AnswerOption[] {
  const ask = e.ask;
  if (!ask) return [];
  if (ask.kind === 'label') return (ask.labels ?? DEFAULT_LABELS).map((label) => ({ value: label, label }));
  if (ask.kind === 'rating') return [];
  if (ask.kind === 'pair') {
    const [a, b] = e.variants;
    return ask.blind || !a || !b ? [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] : [{ value: 'a', label: a.id }, { value: 'b', label: b.id }];
  }
  if (ask.blind) return blindOrder(e.variants, `${e.slug}:${person}`).map((v, i) => ({ value: v.id, label: `Variant ${i + 1}` }));
  return e.variants.map((v) => ({ value: v.id, label: v.id, ...(results ? { detail: resultText(results.perVariant[v.id]) } : {}) }));
}

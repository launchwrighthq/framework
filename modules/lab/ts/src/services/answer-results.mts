// The results of the answers to one question: counts, win rates and label shares with their 95 %
// Wilson intervals, the Newcombe difference of each pair, and mean ratings.
import { newcombe, wilson } from '@launchwrighthq/kernel';
import type { AnswerKind, AnswerRecord } from './answer.mts';

export interface VariantResult {
  count?: number;
  share?: number;
  low?: number;
  high?: number;
  winRate?: number;
  mean?: number;
}

export interface PairResult {
  a: string;
  b: string;
  /** The win rate of `b` minus the win rate of `a`. */
  value: number;
  low: number;
  high: number;
}

export interface AnswerResults {
  perVariant: Record<string, VariantResult>;
  /** Kind `label`: the share of each label over every counted answer. */
  perLabel?: Record<string, VariantResult>;
  /** Kind `pair`: the Newcombe difference of the win rates of each two variants. */
  pairs?: PairResult[];
  people: number;
}

/** One answer that counts, with the variants of its item. For `pair`, the variants are A and B in order. */
export interface CountedAnswer {
  record: AnswerRecord;
  variants: readonly string[];
}

function shareOf(reached: number, exposed: number): VariantResult {
  const { low, high } = wilson(reached, exposed);
  return { count: exposed, share: exposed === 0 ? 0 : reached / exposed, low, high };
}

function choiceResults(variants: readonly string[], answers: readonly CountedAnswer[]): AnswerResults['perVariant'] {
  const out: Record<string, VariantResult> = {};
  for (const id of variants) out[id] = { count: answers.filter((a) => a.record.value === id).length };
  return out;
}

/** A tie gives each side half a win. */
function pairResults(variants: readonly string[], answers: readonly CountedAnswer[]): Pick<AnswerResults, 'perVariant' | 'pairs'> {
  const games = new Map(variants.map((id) => [id, { wins: 0, n: 0 }]));
  for (const { record, variants: sides } of answers) {
    const [a, b] = sides;
    const left = a === undefined ? undefined : games.get(a);
    const right = b === undefined ? undefined : games.get(b);
    if (left === undefined || right === undefined) continue;
    left.n += 1;
    right.n += 1;
    if (record.value === 'a') left.wins += 1;
    else if (record.value === 'b') right.wins += 1;
    else {
      left.wins += 0.5;
      right.wins += 0.5;
    }
  }
  const perVariant: Record<string, VariantResult> = {};
  for (const [id, { wins, n }] of games) {
    const { low, high } = wilson(wins, n);
    perVariant[id] = { count: n, winRate: n === 0 ? 0 : wins / n, low, high };
  }
  const pairs: PairResult[] = [];
  variants.forEach((a, i) => {
    for (const b of variants.slice(i + 1)) {
      const x = games.get(a);
      const y = games.get(b);
      const diff = x && y ? newcombe({ reached: x.wins, exposed: x.n }, { reached: y.wins, exposed: y.n }) : null;
      if (diff !== null) pairs.push({ a, b, ...diff });
    }
  });
  return { perVariant, pairs };
}

/** Per variant: the share of the first label among the answers about its items. */
function labelResults(variants: readonly string[], answers: readonly CountedAnswer[], labels: readonly string[]): Pick<AnswerResults, 'perVariant' | 'perLabel'> {
  const first = labels[0];
  const perVariant: Record<string, VariantResult> = {};
  for (const id of variants) {
    const about = answers.filter((a) => a.variants.includes(id));
    perVariant[id] = shareOf(about.filter((a) => a.record.value === first).length, about.length);
  }
  const perLabel: Record<string, VariantResult> = {};
  for (const label of labels) perLabel[label] = shareOf(answers.filter((a) => a.record.value === label).length, answers.length);
  return { perVariant, perLabel };
}

function ratingResults(variants: readonly string[], answers: readonly CountedAnswer[]): AnswerResults['perVariant'] {
  const out: Record<string, VariantResult> = {};
  for (const id of variants) {
    const values = answers.filter((a) => a.variants.includes(id)).map((a) => Number(a.record.value));
    out[id] = { count: values.length, ...(values.length > 0 ? { mean: values.reduce((s, v) => s + v, 0) / values.length } : {}) };
  }
  return out;
}

/** The results of `answers` of one kind, with a row for each of `variants`. */
export function answerResults(kind: AnswerKind, variants: readonly string[], answers: readonly CountedAnswer[], labels: readonly string[]): AnswerResults {
  const people = new Set(answers.map((a) => a.record.person)).size;
  if (kind === 'choice') return { perVariant: choiceResults(variants, answers), people };
  if (kind === 'pair') return { ...pairResults(variants, answers), people };
  if (kind === 'label') return { ...labelResults(variants, answers, labels), people };
  return { perVariant: ratingResults(variants, answers), people };
}

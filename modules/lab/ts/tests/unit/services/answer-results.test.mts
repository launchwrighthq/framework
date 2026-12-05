import { newcombe, wilson } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import type { AnswerRecord } from '../../../src/services/answer.mts';
import { answerResults, type CountedAnswer } from '../../../src/services/answer-results.mts';

function counted(person: string, kind: AnswerRecord['kind'], value: string | number, variants: string[]): CountedAnswer {
  return { record: { item: 'main', kind, value, person, at: '2026-11-25T10:00:00Z', files: {} } as AnswerRecord, variants };
}

describe('answerResults', () => {
  it('counts each variant of a choice', () => {
    const answers = [counted('ann', 'choice', 'a', ['a', 'b']), counted('bob', 'choice', 'a', ['a', 'b'])];
    expect(answerResults('choice', ['a', 'b'], answers, []).perVariant).toEqual({ a: { count: 2 }, b: { count: 0 } });
  });

  it('counts a pair tie as half a win', () => {
    const { perVariant } = answerResults('pair', ['a', 'b'], [counted('ann', 'pair', 'tie', ['a', 'b'])], []);
    expect(perVariant.a).toEqual({ count: 1, winRate: 0.5, ...wilson(0.5, 1) });
  });

  it('gives the Newcombe difference of each pair', () => {
    const answers = [counted('ann', 'pair', 'a', ['a', 'b']), counted('bob', 'pair', 'a', ['b', 'a']), counted('cat', 'pair', 'b', ['a', 'b'])];
    const { pairs } = answerResults('pair', ['a', 'b'], answers, []);
    // b won the second game from side A and the third from side B, a won the first.
    expect(pairs).toEqual([{ a: 'a', b: 'b', ...newcombe({ reached: 1, exposed: 3 }, { reached: 2, exposed: 3 }) }]);
  });

  it('gives each label share with its Wilson interval', () => {
    const answers = [counted('ann', 'label', 'good', ['a']), counted('bob', 'label', 'redo', ['a']), counted('cat', 'label', 'good', ['b'])];
    const results = answerResults('label', ['a', 'b'], answers, ['good', 'redo']);
    expect(results.perLabel?.good).toEqual({ count: 3, share: 2 / 3, ...wilson(2, 3) });
    expect(results.perVariant.a).toEqual({ count: 2, share: 1 / 2, ...wilson(1, 2) });
  });

  it('gives the mean and count of ratings', () => {
    const answers = [counted('ann', 'rating', 4, ['a']), counted('bob', 'rating', 2, ['a'])];
    expect(answerResults('rating', ['a', 'b'], answers, []).perVariant).toEqual({ a: { count: 2, mean: 3 }, b: { count: 0 } });
  });
});

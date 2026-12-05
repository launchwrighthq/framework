import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { answerInput, answerRecord } from '../../../src/index.mts';
import { goldenCases } from '../../support/golden.mts';

const cases = goldenCases('answer');

describe('answerRecord', () => {
  it('accepts each valid golden case and refuses each refused one', async () => {
    expect(cases.filter((c) => c.valid).length).toBeGreaterThan(3);
    await sweep(cases, (c) => {
      expect(answerRecord.safeParse(c.doc).success, c.name).toBe(c.valid);
    });
  });
});

describe('answerInput', () => {
  it('accepts a posted answer without the fields that the server adds', () => {
    const posted = { item: 'item1', kind: 'pair', value: 'b', person: 'ann' };
    expect(answerInput.parse(posted)).toEqual(posted);
  });

  it('refuses a posted answer that carries the server fields', () => {
    const stored = cases.find((c) => c.name === 'valid-choice')!.doc;
    expect(answerInput.safeParse(stored).success).toBe(false);
  });
});

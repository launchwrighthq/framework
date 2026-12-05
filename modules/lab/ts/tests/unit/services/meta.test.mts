import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { labMeta, labSlug } from '../../../src/index.mts';
import { goldenCases } from '../../support/golden.mts';

const cases = goldenCases('meta');
const doc = (name: string): Record<string, unknown> => cases.find((c) => c.name === name)!.doc as Record<string, unknown>;
const messages = (value: unknown): string[] => labMeta.safeParse(value).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

describe('labMeta', () => {
  it('accepts each valid golden case and refuses each refused one', async () => {
    expect(cases.filter((c) => c.valid).length).toBeGreaterThan(5);
    expect(cases.filter((c) => !c.valid).length).toBeGreaterThan(5);
    await sweep(cases, (c) => {
      expect(labMeta.safeParse(c.doc).success, c.name).toBe(c.valid);
    });
  });

  it('names the missing field of a status', () => {
    expect(messages(doc('refused-picked-without-picked'))).toEqual(['picked: status picked needs picked']);
    expect(messages(doc('refused-shipped-without-ref'))).toEqual(['ref: status shipped needs ref']);
    expect(messages(doc('refused-dropped-without-reason'))).toEqual(['reason: status dropped needs reason']);
  });

  it('names a picked variant that the experiment lacks', () => {
    expect(messages(doc('refused-picked-unknown-variant'))).toEqual(['picked: picked names unknown variant z']);
  });

  it('refuses a date field as an unknown key', () => {
    expect(labMeta.safeParse(doc('refused-date-field')).error?.issues).toMatchObject([{ code: 'unrecognized_keys', keys: ['date'] }]);
  });
});

describe('labSlug', () => {
  it('refuses a slug that holds a date and names the rule', () => {
    for (const dated of ['2026-11-24-x', 'pricing-2026-11-24', 'plan-20261124']) {
      expect(labSlug.safeParse(dated).error?.issues[0]?.message, dated).toMatch(/holds no date/);
    }
  });

  it('accepts a plain slug and a second round', () => {
    for (const plain of ['pricing-page', 'pricing-page-2', 'voice-review', 'x2026']) expect(labSlug.safeParse(plain).success, plain).toBe(true);
  });
});

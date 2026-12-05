import { describe, expect, it } from 'vitest';
import { closestKey, editDistance, knownKeys, openObjects, z } from '../../../src/index.mts';

describe('config keys', () => {
  it('counts the edits between two strings', () => {
    expect([editDistance('form', 'from'), editDistance('', 'abc'), editDistance('same', 'same')]).toEqual([2, 3, 0]);
  });

  it('picks the closest key, case ignored, and the first one on a tie', () => {
    expect(closestKey('TimeoutMs', ['retries', 'timeoutMs'])).toBe('timeoutMs');
    expect(closestKey('ab', ['ax', 'ay'])).toBe('ax');
    expect(closestKey('any', [])).toBeUndefined();
  });

  it('lists the keys at a path through wrappers, records, arrays and unions', () => {
    const schema = z.strictObject({
      pool: z.strictObject({ max: z.number(), min: z.number() }).optional(),
      drivers: z.record(z.string(), z.strictObject({ url: z.string() })),
      hosts: z.array(z.strictObject({ name: z.string() })).optional(),
      adopt: z.discriminatedUnion('from', [z.strictObject({ from: z.literal('a'), folder: z.string() }), z.strictObject({ from: z.literal('b'), through: z.string() })]),
    });
    expect(knownKeys(schema, [])).toEqual(['pool', 'drivers', 'hosts', 'adopt']);
    expect(knownKeys(schema, ['pool'])).toEqual(['max', 'min']);
    expect(knownKeys(schema, ['drivers', 'main'])).toEqual(['url']);
    expect(knownKeys(schema, ['hosts', 0])).toEqual(['name']);
    expect(knownKeys(schema, ['adopt'])).toEqual(['from', 'folder', 'through']);
  });

  it('finds each object that drops or keeps an unknown key, and skips the extra key', () => {
    const schema = z.strictObject({
      strict: z.strictObject({ a: z.string() }),
      plain: z.object({ b: z.string() }).optional(),
      loose: z.array(z.looseObject({ c: z.string() })),
      extra: z.object({ d: z.string() }),
    });
    expect(openObjects(schema)).toEqual(['plain', 'loose.*']);
    expect(openObjects(z.object({}))).toEqual(['(section)']);
  });
});

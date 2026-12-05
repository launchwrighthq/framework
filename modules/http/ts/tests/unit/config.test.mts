import { describe, expect, it } from 'vitest';
import { FORWARD_KEY_MIN, httpConfig } from '../../src/index.mts';

describe('httpConfig', () => {
  it('refuses a forward key shorter than the minimum', () => {
    const parsed = httpConfig.safeParse({ forward: { key: 'k'.repeat(FORWARD_KEY_MIN - 1) } });
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual(['forward.key']);
  });

  it('accepts a forward key of the minimum length', () => {
    expect(httpConfig.parse({ forward: { key: 'k'.repeat(FORWARD_KEY_MIN) } }).forward.key).toBe('k'.repeat(FORWARD_KEY_MIN));
  });
});

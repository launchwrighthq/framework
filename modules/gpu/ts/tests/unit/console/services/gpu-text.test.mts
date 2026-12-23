import { describe, expect, it } from 'vitest';
import { plainText } from '../../../../src/console/services/gpu-text.mts';

describe('plainText', () => {
  it('writes each amount of a refused rent as money', () => {
    const text = 'group chat at 5 of 90 USD minor units, 60 USD minor units reserved for first hours, no room for 40 USD minor units';
    expect(plainText(text)).toBe('group chat at $0.05 of $0.90, $0.60 reserved for first hours, no room for $0.40');
  });

  it('writes the money that other groups keep as money', () => {
    const text = 'group video has 0 USD minor units left, the rest is kept for chat (790 USD minor units)';
    expect(plainText(text)).toBe('group video has $0.00 left, the rest is kept for chat ($7.90)');
  });

  it('leaves a count of GPUs as it is', () => {
    expect(plainText('group video has 0 GPUs left, the rest is kept for chat (2 GPUs)')).toBe('group video has 0 GPUs left, the rest is kept for chat (2 GPUs)');
  });
});

import { describe, expect, it } from 'vitest';
import { rovingIndex } from '../../../src/index.mts';

describe('rovingIndex', () => {
  const none = () => false;
  const second = (i: number) => i === 1;

  it('moves with the arrows of its orientation and wraps', () => {
    expect(rovingIndex('ArrowRight', 0, 3, none)).toBe(1);
    expect(rovingIndex('ArrowRight', 2, 3, none)).toBe(0);
    expect(rovingIndex('ArrowLeft', 0, 3, none)).toBe(2);
    expect(rovingIndex('ArrowDown', 0, 3, none)).toBeNull();
    expect(rovingIndex('ArrowDown', 0, 3, none, 'vertical')).toBe(1);
    expect(rovingIndex('ArrowUp', 0, 3, none, 'vertical')).toBe(2);
  });

  it('skips disabled items, also for Home and End', () => {
    expect(rovingIndex('ArrowRight', 0, 3, second)).toBe(2);
    expect(rovingIndex('ArrowLeft', 2, 3, second)).toBe(0);
    expect(rovingIndex('Home', 2, 3, (i) => i === 0)).toBe(1);
    expect(rovingIndex('End', 0, 3, (i) => i === 2)).toBe(1);
    expect(rovingIndex('Home', -1, 3, none)).toBe(0);
  });

  it('returns null for other keys and when every item is disabled', () => {
    expect(rovingIndex('a', 0, 3, none)).toBeNull();
    expect(rovingIndex('ArrowRight', 0, 3, () => true)).toBeNull();
  });
});

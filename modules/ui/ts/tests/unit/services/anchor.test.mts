import { describe, expect, it } from 'vitest';
import { anchorPlace } from '../../../src/services/anchor.mts';

const VIEW = { width: 1000, height: 800 };
const LIST = { width: 180, height: 120 };

function trigger(left: number, top: number, width = 32, height = 32) {
  return { left, top, right: left + width, bottom: top + height };
}

describe('anchorPlace', () => {
  it('puts the panel 4 px below the trigger at its left edge', () => {
    expect(anchorPlace(trigger(100, 100), LIST, VIEW)).toEqual({ top: 136, left: 100, side: 'below', align: 'start' });
  });

  it('aligns the panel to the right edge of a trigger near the right viewport edge', () => {
    // A row menu in the last column of a grid: the trigger ends at 990, so the list ends there too.
    expect(anchorPlace(trigger(958, 100), LIST, VIEW)).toEqual({ top: 136, left: 810, side: 'below', align: 'end' });
  });

  it('puts the panel above a trigger near the bottom edge', () => {
    expect(anchorPlace(trigger(100, 740), LIST, VIEW)).toEqual({ top: 616, left: 100, side: 'above', align: 'start' });
  });

  it('keeps the panel below when the space above is smaller', () => {
    const tall = { width: 180, height: 700 };
    expect(anchorPlace(trigger(100, 200, 32, 32), tall, VIEW).side).toBe('below');
  });

  it('keeps an 8 px margin from the left and the top viewport edges', () => {
    const wide = { width: 1200, height: 120 };
    expect(anchorPlace(trigger(500, 100), wide, VIEW).left).toBe(8);
    expect(anchorPlace(trigger(100, 500), { width: 180, height: 600 }, VIEW)).toMatchObject({ top: 8, side: 'above' });
  });
});

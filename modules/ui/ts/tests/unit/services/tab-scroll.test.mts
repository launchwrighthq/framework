import { describe, expect, it } from 'vitest';
import { overflowSide, REVEAL_SPACE, revealScroll, scrollStep, wheelShift } from '../../../src/services/tab-scroll.mts';

describe('overflowSide', () => {
  it('gives null when every tab fits, within 1 px', () => {
    expect(overflowSide({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 })).toBeNull();
    expect(overflowSide({ scrollLeft: 0, scrollWidth: 400.5, clientWidth: 400 })).toBeNull();
  });

  it('names the end, both sides and the start as the list scrolls', () => {
    const at = (scrollLeft: number) => overflowSide({ scrollLeft, scrollWidth: 600, clientWidth: 400 });
    expect([at(0), at(100), at(200)]).toEqual(['end', 'both', 'start']);
  });

  it('reads the negative scroll position of a right-to-left list from its start', () => {
    expect(overflowSide({ scrollLeft: -200, scrollWidth: 600, clientWidth: 400 })).toBe('start');
  });
});

describe('scrollStep', () => {
  it('moves 80% of the visible width, 80 px at least, mirrored right to left', () => {
    expect([scrollStep('end', 300, 'ltr'), scrollStep('start', 300, 'ltr'), scrollStep('end', 300, 'rtl'), scrollStep('end', 50, 'ltr')]).toEqual([240, -240, -240, 80]);
  });
});

describe('revealScroll', () => {
  const list = { left: 0, right: 300 };

  it('gives null for a tab that shows in full', () => {
    expect(revealScroll(list, { left: 20, right: 120 }, 50)).toBeNull();
  });

  it('scrolls a tab cut at the end into view with space for the fade', () => {
    expect(revealScroll(list, { left: 260, right: 340 }, 50)).toBe(50 + 40 + REVEAL_SPACE);
  });

  it('scrolls a tab cut at the start into view with space for the fade', () => {
    expect(revealScroll(list, { left: -30, right: 50 }, 100)).toBe(100 - 30 - REVEAL_SPACE);
  });
});

describe('wheelShift', () => {
  const middle = { scrollLeft: 100, scrollWidth: 600, clientWidth: 400 };
  const turn = (deltaY: number, more: Partial<{ deltaX: number; deltaMode: number; ctrlKey: boolean }> = {}) => ({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, ...more });

  it('turns a vertical wheel into a sideways scroll, mirrored right to left', () => {
    expect([wheelShift(turn(60), middle, 'ltr'), wheelShift(turn(-60), middle, 'ltr'), wheelShift(turn(60), middle, 'rtl')]).toEqual([60, -60, -60]);
  });

  it('counts a line as 16 px and a page as the visible width', () => {
    expect([wheelShift(turn(3, { deltaMode: 1 }), middle, 'ltr'), wheelShift(turn(1, { deltaMode: 2 }), middle, 'ltr')]).toEqual([48, 400]);
  });

  it('leaves the turn to the page at the end the wheel moves toward', () => {
    expect(wheelShift(turn(60), { scrollLeft: 200, scrollWidth: 600, clientWidth: 400 }, 'ltr')).toBe(0);
    expect(wheelShift(turn(-60), { scrollLeft: 0, scrollWidth: 600, clientWidth: 400 }, 'ltr')).toBe(0);
  });

  it('leaves a sideways swipe, a pinch zoom and a list that fits to the browser', () => {
    expect(wheelShift(turn(10, { deltaX: 30 }), middle, 'ltr')).toBe(0);
    expect(wheelShift(turn(60, { ctrlKey: true }), middle, 'ltr')).toBe(0);
    expect(wheelShift(turn(60), { scrollLeft: 0, scrollWidth: 400, clientWidth: 400 }, 'ltr')).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { NO_EDGES, REVEAL_MARGIN, revealShift, scrollEdges, type ScrollEdges, stepShift, STEP_SHARE, type TabScrollWatch, watchTabScroll, WHEEL_LINE, wheelShift } from '../../../src/services/tab-scroll.mts';
import { fakeScroll, place } from '../../support/tab-layout.mts';

/** A list of 600 px of tabs in a view of 200 px, scrolled to `scrollLeft`. */
const box = (scrollLeft: number) => ({ scrollWidth: 600, clientWidth: 200, scrollLeft });
const wheel = (init: Partial<WheelEvent>) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...init });

describe('scrollEdges', () => {
  it('reports no edge for a list without overflow', () => {
    expect(scrollEdges({ scrollWidth: 200, clientWidth: 200, scrollLeft: 0 })).toEqual(NO_EDGES);
  });

  it('reports each side that hides tabs', () => {
    expect([box(0), box(150), box(400)].map(scrollEdges)).toEqual([
      { start: false, end: true },
      { start: true, end: true },
      { start: true, end: false },
    ]);
  });

  it('treats a sub-pixel remainder at an end as the end', () => {
    expect(scrollEdges(box(399.5))).toEqual({ start: true, end: false });
  });
});

describe('wheelShift', () => {
  it('turns a vertical wheel turn into a sideways shift', () => {
    expect(wheelShift(box(100), wheel({ deltaY: 120 }))).toBe(120);
    expect(wheelShift(box(100), wheel({ deltaY: -3, deltaMode: 1 }))).toBe(-3 * WHEEL_LINE);
    expect(wheelShift(box(100), wheel({ deltaY: 1, deltaMode: 2 }))).toBe(200);
  });

  it('leaves a sideways swipe and a pinch zoom to the browser', () => {
    expect(wheelShift(box(100), wheel({ deltaX: 40, deltaY: 10 }))).toBe(0);
    expect(wheelShift(box(100), wheel({ deltaY: 120, ctrlKey: true }))).toBe(0);
  });

  it('gives the event back to the page at the end it turns toward', () => {
    expect(wheelShift(box(400), wheel({ deltaY: 120 }))).toBe(0);
    expect(wheelShift(box(0), wheel({ deltaY: -120 }))).toBe(0);
    expect(wheelShift({ scrollWidth: 200, clientWidth: 200, scrollLeft: 0 }, wheel({ deltaY: 120 }))).toBe(0);
  });
});

describe('stepShift', () => {
  it('moves by the step share of the visible width', () => {
    expect(stepShift(box(0), 'end')).toBe(200 * STEP_SHARE);
    expect(stepShift(box(0), 'start')).toBe(-200 * STEP_SHARE);
  });
});

describe('revealShift', () => {
  const list = (scrollLeft: number): HTMLElement => {
    const el = document.createElement('div');
    fakeScroll(el, box(scrollLeft));
    place(el, 0, 200);
    return el;
  };
  const tab = (left: number, right: number): HTMLElement => {
    const el = document.createElement('button');
    place(el, left, right);
    return el;
  };

  it('brings a hidden tab in with room for the arrow and the fade', () => {
    expect(revealShift(list(0), tab(250, 300))).toBe(300 + REVEAL_MARGIN - 200);
    expect(revealShift(list(300), tab(-80, -20))).toBe(-80 - REVEAL_MARGIN);
  });

  it('holds the shift inside the scroll range', () => {
    expect(revealShift(list(380), tab(190, 220))).toBe(20);
    expect(revealShift(list(0), tab(10, 60))).toBe(0);
  });

  it('leaves a tab in the middle of the view in place', () => {
    expect(revealShift(list(100), tab(70, 130))).toBe(0);
  });
});

describe('watchTabScroll', () => {
  let list: HTMLElement;
  let scrollBy: Mock;
  let watch: TabScrollWatch | undefined;
  const seen: ScrollEdges[] = [];

  beforeEach(() => {
    list = document.createElement('div');
    list.innerHTML = '<button>One</button><button>Two</button>';
    document.body.append(list);
    scrollBy = fakeScroll(list, box(0));
    place(list, 0, 200);
  });

  afterEach(() => {
    watch?.stop();
    watch = undefined;
    list.remove();
    seen.length = 0;
    vi.unstubAllGlobals();
  });

  const start = (): TabScrollWatch => {
    watch = watchTabScroll(list, (edges) => seen.push(edges));
    return watch;
  };

  it('reports the edges at the start and on each scroll that changes them', () => {
    start();
    list.scrollLeft = 150;
    list.dispatchEvent(new Event('scroll'));
    list.scrollLeft = 160;
    list.dispatchEvent(new Event('scroll'));
    expect(seen).toEqual([
      { start: false, end: true },
      { start: true, end: true },
    ]);
  });

  it('reads the edges again when the list or a tab resizes', () => {
    const observed: Element[] = [];
    let resized = (): void => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(el: Element): void {
          observed.push(el);
        }
        disconnect(): void {
          observed.length = 0;
        }
      },
    );
    start();
    expect(observed).toEqual([list, ...Array.from(list.children)]);
    fakeScroll(list, { scrollWidth: 200, clientWidth: 200, scrollLeft: 0 });
    resized();
    expect(seen.at(-1)).toEqual(NO_EDGES);
  });

  it('scrolls on a vertical wheel turn and stops the page only while the list moves', () => {
    start();
    const turn = new WheelEvent('wheel', { deltaY: 120, cancelable: true });
    list.dispatchEvent(turn);
    expect(turn.defaultPrevented).toBe(true);
    expect(scrollBy).toHaveBeenCalledWith({ left: 120, behavior: 'auto' });
    list.scrollLeft = 400;
    const atEnd = new WheelEvent('wheel', { deltaY: 120, cancelable: true });
    list.dispatchEvent(atEnd);
    expect(atEnd.defaultPrevented).toBe(false);
  });

  it('jumps on the first reveal and moves smoothly after it', () => {
    const tab = list.children[1] as HTMLElement;
    place(tab, 250, 300);
    start().reveal(tab);
    watch?.reveal(tab);
    expect(scrollBy.mock.calls.map(([options]) => (options as ScrollToOptions).behavior)).toEqual(['auto', 'smooth']);
  });

  it('reveals the tab that takes the focus', () => {
    const tab = list.children[1] as HTMLElement;
    place(tab, 250, 300);
    start();
    tab.focus();
    expect(scrollBy).toHaveBeenCalledWith({ left: 300 + REVEAL_MARGIN - 200, behavior: 'auto' });
  });

  it('steps without motion when the reader asks for reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }));
    start().step('end');
    expect(scrollBy).toHaveBeenCalledWith({ left: 200 * STEP_SHARE, behavior: 'auto' });
  });

  it('removes its listeners when it stops', () => {
    start().stop();
    list.scrollLeft = 150;
    list.dispatchEvent(new Event('scroll'));
    list.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, cancelable: true }));
    expect(seen).toEqual([{ start: false, end: true }]);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

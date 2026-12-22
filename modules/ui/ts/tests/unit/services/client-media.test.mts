// The pure rules of the client navigation and media components.
import { describe, expect, it } from 'vitest';
import { slideAfterDrag } from '../../../src/services/carousel-track.mts';
import { CarouselMachine } from '../../../src/services/machines/carousel.mts';
import { fitFor } from '../../../src/services/machines/image.mts';
import { badgeText } from '../../../src/services/nav-item.mts';
import { rowPage } from '../../../src/services/scroll-row.mts';

describe('badgeText', () => {
  it.each([
    ['nothing for 0', 0, null],
    ['an empty text for a dot', 'dot', ''],
    ['the count', 99, '99'],
    ['99+ over 99', 100, '99+'],
  ] as const)('gives %s as the badge', (_name, badge, text) => {
    expect(badgeText(badge)).toBe(text);
  });
});

describe('rowPage', () => {
  it('moves by the whole items that fit', () => {
    // Three items of 160 px with a gap of 12 px need 504 px.
    expect([rowPage(600, 160, 172), rowPage(504, 160, 172), rowPage(503, 160, 172)]).toEqual([516, 516, 344]);
  });

  it('moves by one item that is wider than the row', () => {
    expect(rowPage(300, 400, 412)).toBe(412);
  });

  it('moves by the width of the row when it holds one item', () => {
    expect(rowPage(300, 160, 0)).toBe(300);
  });
});

describe('slideAfterDrag', () => {
  it.each([
    ['stays after a short drag', 1, 1.19, 1],
    ['turns one slide after a fifth of the width', 1, 1.21, 2],
    ['turns back to the start', 1, 0.75, 0],
    ['stops at the last slide', 3, 3.6, 3],
    ['stops at the first slide', 0, -0.6, 0],
  ])('%s of the track', (_name, from, place, slide) => {
    expect(slideAfterDrag(from, place, 4)).toBe(slide);
  });
});

describe('fitFor', () => {
  it.each([
    ['crops art of the frame shape', 1600, 900, 'cover'],
    ['crops art near the limit', 1200, 1000, 'cover'],
    ['fills around a square', 1000, 1000, 'blur'],
    ['crops art with no size', 0, 0, 'cover'],
  ] as const)('%s in a wide frame', (_name, width, height, fit) => {
    expect(fitFor(width, height, 16 / 9)).toBe(fit);
  });
});

describe('CarouselMachine', () => {
  it('gives no change for the slides that a call passes on its way', () => {
    const seen: number[] = [];
    const m = new CarouselMachine(() => ({ count: 4, onChange: (i) => void seen.push(i) }));
    m.go(3);
    for (const place of [0.6, 1.4, 2.6, 3]) m.scrolled(place);
    expect([seen, m.state().index]).toEqual([[3], 3]);
  });

  it('follows the scroll again after the reader takes the track', () => {
    const m = new CarouselMachine(() => ({ count: 4 }));
    m.go(3);
    m.free();
    m.scrolled(1.4);
    expect(m.state().index).toBe(1);
  });

  it('moves to the last slide when the count falls under the index', () => {
    let count = 4;
    const m = new CarouselMachine(() => ({ count, defaultIndex: 3 }));
    count = 2;
    m.sync();
    expect(m.state().index).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { changeOf, domainOf, FUNNEL_MIN_EDGE, FUNNEL_ZERO_EDGE, funnelNarrows, funnelShapes, linePath, shareText, stackedBars } from '../../../../src/react/index.mts';

const rows = [
  { at: 'd1', a: 2, b: 1 },
  { at: 'd2', a: 6, b: null },
  { at: 'd3', a: 4, b: 3 },
];

describe('domainOf', () => {
  it('keeps zero in the domain by default', () => {
    expect(domainOf(rows, ['a'])).toEqual({ min: 0, max: 6 });
  });

  it('follows the data without zero for a sparkline', () => {
    expect(domainOf(rows, ['a'], false)).toEqual({ min: 2, max: 6 });
  });

  it('centres a flat series and gives 0 to 1 without values', () => {
    expect(domainOf([{ at: 1, a: 5 }], ['a'], false)).toEqual({ min: 4.5, max: 5.5 });
    expect(domainOf([], ['a'])).toEqual({ min: 0, max: 1 });
  });
});

describe('linePath', () => {
  it('draws one point per row from left to right with the maximum at the top', () => {
    expect(linePath(rows, 'a', { min: 0, max: 6 }, 100, 60)).toBe('M0 40 L50 0 L100 20');
  });

  it('breaks the line at a missing value', () => {
    expect(linePath(rows, 'b', { min: 0, max: 3 }, 100, 60)).toBe('M0 40 M100 0');
  });
});

describe('stackedBars', () => {
  it('stacks the series of each row from the bottom against the largest total', () => {
    const segments = stackedBars(rows, ['a', 'b'], 300, 70, 0);
    expect(segments.map((s) => [s.index, s.key, s.y, s.height])).toEqual([
      [0, 'a', 50, 20],
      [0, 'b', 40, 10],
      [1, 'a', 10, 60],
      [2, 'a', 30, 40],
      [2, 'b', 0, 30],
    ]);
    expect(segments[0]).toMatchObject({ x: 0, width: 100 });
  });
});

describe('changeOf', () => {
  it('gives the signed percent against the prior size', () => {
    expect(changeOf(120, 100, { locale: 'en' })).toEqual({ text: '+20.0%', trend: 'up' });
    expect(changeOf(-50, -100, { locale: 'en' })).toEqual({ text: '+50.0%', trend: 'up' });
    expect(changeOf(97, 100, { locale: 'en' })).toEqual({ text: '-3.0%', trend: 'down' });
  });

  it('gives percentage points for two shares', () => {
    expect(changeOf(0.082, 0.07, { points: true, locale: 'en' })).toEqual({ text: '+1.2 pt', trend: 'up' });
  });

  it('gives nothing against zero or for a change that rounds to zero', () => {
    expect(changeOf(5, 0)).toBeNull();
    expect(changeOf(100.01, 100)).toBeNull();
  });
});

describe('shareText', () => {
  it('cuts a share to no decimals from 10%, one from 1% and two significant digits below', () => {
    expect(shareText(557, 1000, 'en')).toBe('55%');
    expect(shareText(319, 10_000, 'en')).toBe('3.1%');
    expect(shareText(17, 100_000, 'en')).toBe('0.017%');
  });

  it('never reads 0% for a nonzero part, and gives nothing over a whole of 0', () => {
    expect(shareText(1, 10_000_000, 'en')).toBe('<0.01%');
    expect(shareText(0, 40, 'en')).toBe('0%');
    expect(shareText(3, 0, 'en')).toBeNull();
  });
});

describe('funnelNarrows', () => {
  it('refuses a step that counts more than the step before it', () => {
    expect(funnelNarrows([100, 40, 40, 5])).toBe(true);
    expect(funnelNarrows([100, 40, 41])).toBe(false);
  });
});

describe('funnelShapes', () => {
  const steps = [
    { key: 'visit', value: 200 },
    { key: 'signup', value: 100 },
    { key: 'paid', value: 1 },
    { key: 'renewed', value: 0 },
  ];
  const edge = (points: string | undefined, side: 0 | 1): number => {
    const ys = (points ?? '').split(' ').map((p) => Number(p.split(',')[1]));
    return (ys[3 - side] ?? 0) - (ys[side] ?? 0);
  };

  it('fills the first slot and narrows each later slot from the step before to its own share', () => {
    const shapes = funnelShapes(steps.slice(0, 2), 200, 100);
    expect(shapes.map((s) => s.points)).toEqual(['0,0 100,0 100,100 0,100', '100,0 200,25 200,75 100,100']);
  });

  it('keeps a tiny step at the minimum edge and draws a step of 0 as a rule', () => {
    const [, , paid, renewed] = funnelShapes(steps, 400, 100);
    expect(edge(paid?.points, 1)).toBe(FUNNEL_MIN_EDGE);
    expect(edge(renewed?.points, 0)).toBe(FUNNEL_MIN_EDGE);
    expect(edge(renewed?.points, 1)).toBe(FUNNEL_ZERO_EDGE);
  });
});

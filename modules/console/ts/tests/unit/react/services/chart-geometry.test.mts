import { describe, expect, it } from 'vitest';
import { changeOf, shareText } from '../../../../src/react/index.mts';
import { FUNNEL_MIN_EDGE, FUNNEL_ZERO_EDGE, funnelNarrows, funnelSegment, funnelShapes } from '../../../../src/react/services/charts.tsx';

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

describe('funnelSegment', () => {
  it('narrows down the box from the edge before to its own edge in the horizontal layout', () => {
    // 100 of a first step of 200 is half of the 80 px height: a 40 px edge, centred.
    expect(funnelSegment(200, 100, 200, 100, 80, { vertical: false })).toBe('0,0 100,20 100,60 0,80');
  });

  it('narrows across the box from top to bottom in the vertical layout', () => {
    expect(funnelSegment(200, 100, 200, 120, 48, { vertical: true })).toBe('0,0 120,0 90,48 30,48');
  });

  it('draws a step of 0 as a rule of the zero edge', () => {
    expect(funnelSegment(10, 0, 200, 100, 80, { vertical: false })).toBe(`0,36 100,${40 - FUNNEL_ZERO_EDGE / 2} 100,${40 + FUNNEL_ZERO_EDGE / 2} 0,44`);
  });
});

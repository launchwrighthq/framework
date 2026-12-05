import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FunnelChart, funnelShapes, type FunnelStep } from '../../../../src/react/index.mts';

afterEach(() => cleanup());

const STEPS: FunnelStep[] = [
  { key: 'visit', label: 'Visited', value: 2000 },
  { key: 'signup', label: 'Signed up', value: 500, prior: 400 },
  { key: 'paid', label: 'Paid', value: 50, hint: 'First payment only' },
];

describe('FunnelChart', () => {
  it('draws one SVG shape per step and names the chart for assistive technology', () => {
    const { container } = render(<FunnelChart steps={STEPS} label="Sign-up funnel" height={120} />);
    expect(screen.getByRole('img', { name: 'Sign-up funnel' })).toBeTruthy();
    const polygons = [...container.querySelectorAll('svg polygon')];
    expect(polygons.map((p) => p.getAttribute('data-step'))).toEqual(['visit', 'signup', 'paid']);
    expect(polygons.map((p) => p.getAttribute('points'))).toEqual(funnelShapes(STEPS, 600, 120).map((s) => s.points));
    expect(polygons[2]?.querySelector('title')?.textContent).toBe('Paid: 50');
  });

  it('lists each count with its conversion from the step before and its share of the first step', () => {
    render(<FunnelChart steps={STEPS} label="Sign-up funnel" locale="en" formatValue={(v) => `${v} users`} />);
    const list = screen.getByRole('list', { name: 'Sign-up funnel' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.lw-console-funnel-count')?.textContent)).toEqual(['2000 users', '500 users↑+25.0%', '50 users']);
    expect(items[0]?.querySelectorAll('.lw-console-funnel-share')).toHaveLength(0);
    expect(items[1]?.querySelector('[data-share="conversion"]')?.textContent).toBe('25% of Visited');
    expect(items[1]?.querySelector('[data-share="first"]')).toBeNull();
    expect(items[2]?.querySelector('[data-share="conversion"]')?.textContent).toBe('10% of Signed up');
    expect(items[2]?.querySelector('[data-share="first"]')?.textContent).toBe('2.5% of Visited, the first step');
    expect(items[2]?.querySelector('.lw-console-funnel-hint')?.textContent).toBe('First payment only');
  });

  it('shows the change of a step against its prior period with the given sentence', () => {
    render(<FunnelChart steps={STEPS} label="Sign-up funnel" compareSentence={(change) => `${change} against last week`} />);
    expect(screen.getByLabelText('+25.0% against last week').getAttribute('data-trend')).toBe('up');
  });

  it('says so in an alert and draws no shape when a step counts more than the step before', () => {
    const { container } = render(<FunnelChart steps={[STEPS[0] as FunnelStep, { key: 'up', label: 'Grew', value: 2001 }]} label="Sign-up funnel" />);
    expect(screen.getByRole('alert').textContent).toBe('Sign-up funnel: a step counts more than the step before it, so these counts are not a funnel.');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows the loading and empty states of the frame without the step list', () => {
    render(<FunnelChart steps={STEPS} label="Sign-up funnel" loading />);
    expect(screen.getByRole('img', { name: 'Sign-up funnel: loading' })).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    cleanup();
    render(<FunnelChart steps={STEPS.map((s) => ({ ...s, value: 0 }))} label="Sign-up funnel" />);
    expect(screen.getByRole('img', { name: 'Sign-up funnel: no data in this range' })).toBeTruthy();
  });
});

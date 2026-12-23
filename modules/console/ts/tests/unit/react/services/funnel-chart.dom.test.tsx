// FunnelChart in jsdom: the first step as a figure, one focusable column per later step with a
// tooltip of its counts and shares, the vertical layout of a narrow box, the alert of a funnel
// that grows, and the loading and empty states.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { FUNNEL_VERTICAL_BELOW, FunnelChart, type FunnelOption, FunnelPicker, type FunnelStep } from '../../../../src/react/services/charts.tsx';
import { fakeApi, meOf, preferenceStore, WithConsole } from '../../../support/dom.tsx';

afterEach(() => {
  cleanup();
  // jsdom declares clientWidth on Element, so without the own property of boxWidth it reads 0 again.
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

/** jsdom lays nothing out, so the box width the funnel measures is set on every element. */
function boxWidth(px: number): void {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => px });
}

const STEPS: FunnelStep[] = [
  { key: 'visit', label: 'Visited', value: 2000 },
  { key: 'signup', label: 'Signed up', value: 500, prior: 400 },
  { key: 'paid', label: 'Paid', value: 50, hint: 'First payment only' },
];

describe('FunnelChart', () => {
  it('draws the first step as a large figure and one shape per later step', () => {
    const { container } = render(<FunnelChart steps={STEPS} label="Sign-up funnel" formatValue={(v) => `${v}`} />);
    const figure = screen.getByRole('figure', { name: 'Sign-up funnel' });
    expect(figure.getAttribute('data-orientation')).toBe('horizontal');
    expect(figure.querySelector('.lw-console-funnel-first .lw-console-funnel-figure')?.textContent).toBe('2000');
    const list = screen.getByRole('list', { name: 'Sign-up funnel' });
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('data-step'))).toEqual(['signup', 'paid']);
    expect(container.querySelectorAll('.lw-console-funnel-steps polygon')).toHaveLength(2);
  });

  it('opens a tooltip of the count, the shares and the change when a step takes focus', () => {
    render(<FunnelChart steps={STEPS} label="Sign-up funnel" locale="en" formatValue={(v) => `${v} users`} compareSentence={(change) => `${change} against last week`} />);
    const paid = screen.getByRole('button', { name: /^Paid: 50 users/ });
    fireEvent.focus(paid);
    const tip = screen.getByRole('tooltip');
    expect([...tip.children].map((line) => line.textContent)).toEqual(['Paid: 50 users', '10% of Signed up', '2.5% of Visited, the first step', 'First payment only']);
    fireEvent.keyDown(paid, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: /^Signed up: 500 users/ }));
    expect(screen.getByRole('tooltip').textContent).toContain('+25.0% against last week');
  });

  it('runs top to bottom under 480 px of its own width', () => {
    boxWidth(FUNNEL_VERTICAL_BELOW - 80);
    const { container } = render(<FunnelChart steps={STEPS} label="Sign-up funnel" />);
    expect(screen.getByRole('figure', { name: 'Sign-up funnel' }).getAttribute('data-orientation')).toBe('vertical');
    // The segment of the vertical layout is 40 % of the 400 px box and one 64 px row high.
    expect(container.querySelector('.lw-console-funnel-steps svg')?.getAttribute('viewBox')).toBe('0 0 160 64');
  });

  it('says so in an alert and draws no shape when a step counts more than the step before', () => {
    const { container } = render(<FunnelChart steps={[STEPS[0] as FunnelStep, { key: 'up', label: 'Grew', value: 2001 }]} label="Sign-up funnel" />);
    expect(screen.getByRole('alert').textContent).toBe('Sign-up funnel: a step counts more than the step before it, so these counts are not a funnel.');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows the loading and empty states of the frame without the steps', () => {
    render(<FunnelChart steps={STEPS} label="Sign-up funnel" loading />);
    expect(screen.getByRole('img', { name: 'Sign-up funnel: loading' })).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    cleanup();
    render(<FunnelChart steps={STEPS.map((s) => ({ ...s, value: 0 }))} label="Sign-up funnel" />);
    expect(screen.getByRole('img', { name: 'Sign-up funnel: no data in this range' })).toBeTruthy();
  });
});

describe('FunnelPicker', () => {
  const FUNNELS: FunnelOption[] = [
    { key: 'signup', label: 'Sign-up', steps: STEPS },
    { key: 'renewal', label: 'Renewal', steps: [{ key: 'due', label: 'Due', value: 90 }, { key: 'renewed', label: 'Renewed', value: 60 }] },
  ];
  const show = (saved: Map<string, unknown>, funnels: FunnelOption[] = FUNNELS) =>
    render(
      <WithConsole me={meOf([])} client={fakeApi([preferenceStore(saved)]).client} history={createMemoryHistory('/')}>
        <FunnelPicker id="orders" label="Orders" funnels={funnels} />
      </WithConsole>,
    );

  it('draws the first funnel and saves the one that the operator picks', async () => {
    const saved = new Map<string, unknown>();
    show(saved);
    expect(await screen.findByRole('figure', { name: 'Orders: Sign-up' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Orders: funnel' }), { target: { value: 'renewal' } });
    expect(screen.getByRole('figure', { name: 'Orders: Renewal' })).toBeTruthy();
    await waitFor(() => expect(saved.get('funnel.orders')).toBe('renewal'));
  });

  it('opens on the saved funnel, and on the first one when the saved one is gone', async () => {
    const { unmount } = show(new Map([['funnel.orders', 'renewal']]));
    expect(await screen.findByRole('figure', { name: 'Orders: Renewal' })).toBeTruthy();
    unmount();
    show(new Map([['funnel.orders', 'old']]));
    expect(await screen.findByRole('figure', { name: 'Orders: Sign-up' })).toBeTruthy();
  });

  it('draws one funnel with no picker', () => {
    show(new Map(), FUNNELS.slice(0, 1));
    expect(screen.getByRole('figure', { name: 'Orders' })).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

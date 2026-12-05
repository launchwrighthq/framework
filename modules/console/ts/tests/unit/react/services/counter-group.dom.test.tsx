import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { type ConsoleRange, type Counter, CounterGroup } from '../../../../src/react/index.mts';

afterEach(() => cleanup());

const COUNTERS: Counter[] = [
  { key: 'signups', label: 'Sign-ups', value: 120, prior: 100 },
  { key: 'refunds', label: 'Refunds', value: 6, prior: 4, inverse: true },
  { key: 'rate', label: 'Paid share', value: 0.082, prior: 0.07, points: true, format: (v) => `${(v * 100).toFixed(1)}%` },
  { key: 'churn', label: 'Churned', value: null, prior: 3 },
];

function cards(): Element[] {
  return [...screen.getByRole('group', { name: 'Today' }).querySelectorAll('section.lw-stat-card')];
}

describe('CounterGroup', () => {
  it('shows each counter with its label, its value and its change against the prior period', () => {
    render(<CounterGroup counters={COUNTERS} range="7d" label="Today" formatValue={(v) => `${v}`} />);
    expect(cards().map((c) => [c.querySelector('.lw-stat-card__label')?.textContent, c.querySelector('.lw-stat-card__value')?.textContent])).toEqual([
      ['Sign-ups', '120'],
      ['Refunds', '6'],
      ['Paid share', '8.2%'],
      ['Churned', '-'],
    ]);
    expect(screen.getByLabelText('+20.0% against the 7 days before').getAttribute('data-good')).toBe('true');
    expect(screen.getByLabelText('+50.0% against the 7 days before').getAttribute('data-good')).toBe('false');
    expect(screen.getByLabelText('+1.2 pt against the 7 days before')).toBeTruthy();
    expect(cards()[3]?.querySelector('.lw-console-compare')).toBeNull();
  });

  it('names the compare period of the range and shows no change for all time or with compare off', () => {
    render(<CounterGroup counters={COUNTERS.slice(0, 1)} range="today" label="Today" />);
    expect(screen.getByLabelText('+20.0% against yesterday up to this time')).toBeTruthy();
    cleanup();
    render(<CounterGroup counters={COUNTERS.slice(0, 1)} range="all" label="Today" />);
    expect(document.querySelector('.lw-console-compare')).toBeNull();
    cleanup();
    render(<CounterGroup counters={COUNTERS.slice(0, 1)} range="7d" compare={false} label="Today" />);
    expect(document.querySelector('.lw-console-compare')).toBeNull();
  });

  it('drives the range and the compare from its range select', () => {
    function Harness(): ReactNode {
      const [range, setRange] = useState<ConsoleRange>('30d');
      const [compare, setCompare] = useState(true);
      return <CounterGroup counters={COUNTERS.slice(0, 1)} range={range} onRangeChange={setRange} compare={compare} onCompareChange={setCompare} label="Today" />;
    }
    render(<Harness />);
    expect(screen.getByLabelText('+20.0% against the 30 days before')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare with the period before' }));
    expect(document.querySelector('.lw-console-compare')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare with the period before' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Range' }), { target: { value: 'yesterday' } });
    expect(screen.getByLabelText('+20.0% against the day before')).toBeTruthy();
  });

  it('keeps the labels over skeletons while loading, and shows the error with a retry once it fails', () => {
    let retried = 0;
    render(<CounterGroup counters={COUNTERS} range="7d" label="Today" loading />);
    expect(cards().every((c) => c.getAttribute('aria-busy') === 'true')).toBe(true);
    expect(cards().map((c) => c.querySelector('.lw-stat-card__label')?.textContent)).toEqual(['Sign-ups', 'Refunds', 'Paid share', 'Churned']);
    cleanup();
    render(<CounterGroup counters={COUNTERS} range="7d" label="Today" loading error="The server did not answer." onRetry={() => (retried += 1)} />);
    expect(screen.getByRole('alert').textContent).toContain('The server did not answer.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retried).toBe(1);
  });
});

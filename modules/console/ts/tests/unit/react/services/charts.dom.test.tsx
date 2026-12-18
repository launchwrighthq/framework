// The chart kit in jsdom: frame states, lines and bars, legend toggles, the change badge, the
// stat strip, the range select with compare and the range poll.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  axisTicks,
  clearPollCache,
  Compare,
  type ConsoleRange,
  type RangeSpan,
  RangeSelect,
  StackedBars,
  StatStrip,
  TimeSeries,
  useRangePoll,
} from '../../../../src/react/index.mts';

afterEach(() => {
  cleanup();
  clearPollCache();
});

const SERIES = [
  { key: 'signups', label: 'Sign-ups' },
  { key: 'paid', label: 'Paid' },
];
const ROWS = [
  { at: '2026-11-11', signups: 4, paid: 1 },
  { at: '2026-11-12', signups: 8, paid: 2 },
  { at: '2026-11-13', signups: 6, paid: 3 },
];

describe('TimeSeries', () => {
  it('draws one line per series and names the chart for assistive technology', () => {
    const { container } = render(<TimeSeries rows={ROWS} series={SERIES} label="Sign-ups per day" formatValue={(v) => `${v}`} />);
    expect(screen.getByRole('img', { name: 'Sign-ups per day' })).toBeTruthy();
    expect(container.querySelectorAll('g[data-series] > path:not([data-prior])')).toHaveLength(2);
    expect(container.querySelector('.lw-console-chart-top')?.textContent).toBe('8');
    expect(container.querySelector('.lw-console-chart-last')?.textContent).toBe('2026-11-13');
  });

  it('hides a series with its legend button and keeps the last one', () => {
    const { container } = render(<TimeSeries rows={ROWS} series={SERIES} label="Sign-ups per day" />);
    fireEvent.click(screen.getByRole('button', { name: 'Paid' }));
    expect(screen.getByRole('button', { name: 'Paid' }).getAttribute('aria-pressed')).toBe('false');
    expect([...container.querySelectorAll('g[data-series]')].map((g) => g.getAttribute('data-series'))).toEqual(['signups']);
    expect((screen.getByRole('button', { name: 'Sign-ups' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('draws the prior period as dashed lines', () => {
    const prior = ROWS.map((r) => ({ ...r, signups: r.signups - 1 }));
    const { container } = render(<TimeSeries rows={ROWS} prior={prior} series={SERIES} label="Sign-ups per day" />);
    expect(container.querySelectorAll('path[data-prior="true"]')).toHaveLength(2);
  });

  it('says loading while the read is out and no data for an empty range', () => {
    render(<TimeSeries rows={[]} series={SERIES} label="Revenue" loading />);
    expect(screen.getByRole('img', { name: 'Revenue: loading' })).toBeTruthy();
    cleanup();
    render(<TimeSeries rows={[]} series={SERIES} label="Revenue" />);
    expect(screen.getByRole('img', { name: 'Revenue: no data in this range' })).toBeTruthy();
  });
});

describe('ChartFrame loading', () => {
  it('draws the kit chart placeholder at the chart height with no visible text', () => {
    const { container } = render(<StackedBars rows={[]} series={SERIES} label="Orders" height={160} loading />);
    const figure = container.querySelector('figure.lw-console-chart') as HTMLElement;
    expect(figure.getAttribute('aria-busy')).toBe('true');
    expect(figure.getAttribute('data-state')).toBe('loading');
    expect(screen.getByRole('img', { name: 'Orders: loading' }).querySelector('.lw-chart-skeleton--bars')).not.toBeNull();
    expect((figure.querySelector('.lw-chart-skeleton__plot') as HTMLElement).style.height).toBe('160px');
    expect(figure.querySelectorAll('.lw-chart-skeleton__chip')).toHaveLength(SERIES.length);
    expect(figure.textContent).toBe('');
    expect(figure.querySelector('.lw-console-chart-note')).toBeNull();
  });

  it('draws a ghost line for a time series', () => {
    const { container } = render(<TimeSeries rows={[]} series={SERIES} label="Revenue" loading />);
    expect(container.querySelector('.lw-chart-skeleton--line path.lw-chart-skeleton__ghost')).not.toBeNull();
    expect((container.querySelector('.lw-chart-skeleton__plot') as HTMLElement).style.height).toBe('240px');
  });
});

describe('StackedBars', () => {
  it('draws a segment per series and row with a title per value', () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES} label="Orders" formatTime={(at) => `day ${at}`} />);
    const rects = [...container.querySelectorAll('rect')];
    expect(rects).toHaveLength(6);
    expect(rects[0]?.querySelector('title')?.textContent).toBe('day 2026-11-11: Sign-ups 4');
  });

  it('labels round grid values and spread time labels with ticks', () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES} label="Orders" formatTime={(at) => `day ${at}`} ticks={{ y: 4, x: 2 }} />);
    const ticks = (axis: string): string[] => [...container.querySelectorAll(`.lw-console-chart-tick[data-axis="${axis}"]`)].map((n) => n.textContent ?? '');
    // The tallest column holds 8 + 2 = 10.
    expect(ticks('y')).toEqual(['0', '5', '10']);
    expect(ticks('x')).toEqual(['day 2026-11-11', 'day 2026-11-13']);
    expect(container.querySelectorAll('line.lw-console-chart-grid')).toHaveLength(3);
    expect(container.querySelector('.lw-console-chart-top')).toBeNull();
  });

  it('scales the columns to the top grid value', () => {
    const { container } = render(<StackedBars rows={[{ at: 'a', signups: 5 }]} series={SERIES.slice(0, 1)} label="Orders" height={240} ticks={{ y: 4, x: 1 }} />);
    // A top of 5 in 4 steps gives steps of 2 up to 6, so the column is 5/6 of 240 px.
    const rect = container.querySelector('rect');
    expect(rect?.getAttribute('height')).toBe('200');
    expect(rect?.getAttribute('y')).toBe('40');
  });
});

describe('axisTicks', () => {
  it('gives round steps from zero that reach the top', () => {
    expect(axisTicks(510, 4)).toEqual([0, 200, 400, 600]);
    expect(axisTicks(51, 4)).toEqual([0, 20, 40, 60]);
    expect(axisTicks(0.3, 3)).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('gives one step for an empty chart', () => {
    expect(axisTicks(0, 4)).toEqual([0, 1]);
  });
});

describe('Compare', () => {
  it('shows a signed change with its sentence and marks a bad rise', () => {
    render(<Compare current={130} prior={100} inverse />);
    const badge = screen.getByLabelText('+30.0% against the prior period');
    expect(badge.getAttribute('data-trend')).toBe('up');
    expect(badge.getAttribute('data-good')).toBe('false');
  });

  it('shows nothing against a prior of zero', () => {
    const { container } = render(<Compare current={5} prior={0} />);
    expect(container.textContent).toBe('');
  });
});

describe('StatStrip', () => {
  it('shows one stat card per cell and skeletons while loading', () => {
    render(<StatStrip label="Today" cells={[{ key: 'users', label: 'Users', value: '12' }, { key: 'paid', label: 'Paid', value: '3', loading: true }]} />);
    const strip = screen.getByRole('group', { name: 'Today' });
    const cards = strip.querySelectorAll('section.lw-stat-card');
    expect(cards).toHaveLength(2);
    expect(cards[1]?.getAttribute('aria-busy')).toBe('true');
    expect(cards[0]?.querySelector('.lw-stat-card__value')?.textContent).toBe('12');
  });

  it('draws the delta of a cell against the prior period in its corner', () => {
    render(<StatStrip label="Revenue" cells={[{ key: 'paid', label: 'Paid', value: '150', delta: { current: 150, prior: 120 } }, { key: 'refunds', label: 'Refunds', value: '9', delta: { current: 9, prior: 6, inverse: true } }]} />);
    const corners = [...screen.getByRole('group', { name: 'Revenue' }).querySelectorAll('.lw-console-compare')];
    expect(corners.map((c) => [c.getAttribute('data-trend'), c.getAttribute('data-good')])).toEqual([
      ['up', 'true'],
      ['up', 'false'],
    ]);
    expect(screen.getByRole('group', { name: 'Revenue' }).getAttribute('data-cells')).toBe('2');
  });
});

function RangeHarness(): ReactNode {
  const [range, setRange] = useState<ConsoleRange>('7d');
  const [compare, setCompare] = useState(false);
  return (
    <>
      <RangeSelect value={range} onChange={setRange} compare={compare} onCompareChange={setCompare} />
      <output>{`${range}:${compare}`}</output>
    </>
  );
}

describe('RangeSelect', () => {
  it('changes the range and turns the compare on, and offers no compare for all', () => {
    render(<RangeHarness />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Compare with the period before' }));
    expect(screen.getByRole('status').textContent).toBe('7d:true');
    fireEvent.change(screen.getByRole('combobox', { name: 'Range' }), { target: { value: 'all' } });
    expect(screen.getByRole('status').textContent).toBe('all:true');
    expect((screen.getByRole('checkbox', { name: 'Compare with the period before' }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe('useRangePoll with keep', () => {
  it('keeps the answer of the range before while the new range reads', async () => {
    const answers: Array<(value: string) => void> = [];
    const read = (): Promise<string> => new Promise((resolve) => answers.push(resolve));
    function Card({ range }: { range: ConsoleRange }): ReactNode {
      const poll = useRangePoll(read, range, { keep: true });
      return <p data-testid="card">{`${poll.loading ? 'reading' : 'idle'} ${poll.data ?? 'none'}`}</p>;
    }
    const view = render(<Card range="today" />);
    expect(screen.getByTestId('card').textContent).toBe('reading none');
    await act(async () => answers[0]?.('today figures'));
    view.rerender(<Card range="7d" />);
    expect(screen.getByTestId('card').textContent).toBe('reading today figures');
    await act(async () => answers[1]?.('week figures'));
    await waitFor(() => expect(screen.getByTestId('card').textContent).toBe('idle week figures'));
  });
});

describe('RangeSelect ghost', () => {
  it('draws a calendar icon and keeps the label for assistive technology', () => {
    const { container } = render(<RangeSelect variant="ghost" value="7d" label="Orders range" onChange={() => undefined} />);
    const range = container.querySelector('.lw-console-range') as HTMLElement;
    expect(range.getAttribute('data-variant')).toBe('ghost');
    expect(range.querySelector('.lw-console-range-field > svg.lw-console-icon')).not.toBeNull();
    expect(screen.getByRole('combobox', { name: 'Orders range' })).toBeTruthy();
  });
});

describe('useRangePoll', () => {
  it('reads the span of the range and shows no answer of another range', async () => {
    const asked: Array<[string, boolean, number | null]> = [];
    const answers: Array<(value: string) => void> = [];
    const read = (span: RangeSpan, compare: boolean): Promise<string> => {
      asked.push([span.range, compare, span.prior === null ? null : span.to - (span.prior.to ?? 0)]);
      return new Promise((resolve) => answers.push(resolve));
    };
    const now = () => Date.parse('2026-11-13T14:00:00Z');
    function Card({ range }: { range: ConsoleRange }): ReactNode {
      const poll = useRangePoll(read, range, { compare: true, now });
      return <p data-testid="card">{poll.loading ? 'loading' : (poll.data ?? 'none')}</p>;
    }
    const view = render(<Card range="today" />);
    await act(async () => answers[0]?.('today figures'));
    expect(screen.getByTestId('card').textContent).toBe('today figures');
    view.rerender(<Card range="7d" />);
    expect(screen.getByTestId('card').textContent).toBe('loading');
    await act(async () => answers[1]?.('week figures'));
    await waitFor(() => expect(screen.getByTestId('card').textContent).toBe('week figures'));
    expect(asked).toEqual([
      ['today', true, 24 * 3600_000],
      ['7d', true, 7 * 24 * 3600_000],
    ]);
  });
});

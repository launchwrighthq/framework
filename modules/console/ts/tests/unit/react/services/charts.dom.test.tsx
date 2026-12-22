// The chart kit in jsdom: frame states, the legend under each chart kind, the tooltip box that the
// keyboard opens, the axes, the change badge, the stat strip, the range select and the range poll.
// jsdom measures every box as 0 wide, so each chart draws at the frame's fallback width.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearPollCache, Compare, CONSOLE_CSS, type ConsoleRange, type RangeSpan, RangeSelect, StatStrip, useRangePoll } from '../../../../src/react/index.mts';
import { axisTicks, CHART_COLORS, fillSpan, Sparkline, StackedBars, TimeSeries, tickText, timeText } from '../../../../src/react/services/charts.tsx';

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
const day = (at: string | number): string => `day ${at}`;

function rule(selector: string): string {
  return CONSOLE_CSS.split('\n').find((l) => l.startsWith(`${selector} {`)) ?? '';
}

/** The legend under the plot: a list in the caption of the figure, after the image. */
function legendOf(container: HTMLElement): HTMLElement {
  const legend = container.querySelector('figure.lw-console-chart > figcaption.lw-console-chart-legend > ul.lw-console-legend');
  if (legend === null) throw new Error('the chart drew no legend under its plot');
  return legend as HTMLElement;
}

/** Focus puts the tooltip on the first point, and each ArrowRight moves it one point on. */
async function tooltipAt(container: HTMLElement, steps: number): Promise<HTMLElement> {
  const surface = container.querySelector('svg.recharts-surface');
  if (surface === null) throw new Error('recharts drew no surface');
  fireEvent.focus(surface);
  for (let i = 0; i < steps; i += 1) fireEvent.keyDown(surface, { key: 'ArrowRight' });
  return waitFor(() => {
    const box = container.querySelector('.lw-console-chart-tooltip');
    if (box === null) throw new Error('no tooltip box');
    return box as HTMLElement;
  });
}

const rowsOf = (box: HTMLElement): string[][] => [...box.querySelectorAll('.lw-console-chart-tooltip-row')].map((row) => [...row.children].map((c) => c.textContent ?? '').filter((t) => t !== ''));

describe('chart legend', () => {
  it('centres the legend in its row and in each line of items', () => {
    expect(rule('.lw-console-chart-legend')).toContain('justify-content: center');
    expect(rule('.lw-console-legend')).toContain('justify-content: center');
  });
});

describe('TimeSeries', () => {
  it('draws one monotone line per series with y ticks and grid lines, named for assistive technology', () => {
    const { container } = render(<TimeSeries rows={ROWS} series={SERIES} label="Sign-ups per day" formatTime={day} />);
    expect(screen.getByRole('img', { name: 'Sign-ups per day' })).toBeTruthy();
    expect(container.querySelectorAll('.lw-console-chart-line path.recharts-line-curve')).toHaveLength(2);
    expect(container.querySelectorAll('text.lw-console-chart-tick[data-axis="y"]').length).toBeGreaterThan(1);
    expect(container.querySelectorAll('.recharts-cartesian-grid-horizontal line').length).toBeGreaterThan(1);
    expect([...container.querySelectorAll('text.lw-console-chart-tick[data-axis="x"]')].map((n) => n.textContent)).toEqual(ROWS.map((r) => day(r.at)));
  });

  it('puts a toggle per series in the legend under the plot and keeps the last shown series', () => {
    const { container } = render(<TimeSeries rows={ROWS} series={SERIES} label="Sign-ups per day" />);
    const legend = legendOf(container);
    fireEvent.click(within(legend).getByRole('button', { name: 'Paid' }));
    expect(within(legend).getByRole('button', { name: 'Paid' }).getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('.lw-console-chart-line')).toHaveLength(1);
    const last = within(legend).getByRole('button', { name: 'Sign-ups' });
    expect(last.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(last);
    expect(container.querySelectorAll('.lw-console-chart-line')).toHaveLength(1);
  });

  it('names a single series in a plain legend label with no button', () => {
    const { container } = render(<TimeSeries rows={ROWS} series={SERIES.slice(0, 1)} label="Sign-ups per day" />);
    expect(legendOf(container).textContent).toBe('Sign-ups');
    expect(within(legendOf(container)).queryByRole('button')).toBeNull();
  });

  it('shows the time and each shown series with its swatch and format in the tooltip box', async () => {
    const { container } = render(<TimeSeries rows={ROWS} series={[SERIES[0] as (typeof SERIES)[0], { ...(SERIES[1] as (typeof SERIES)[1]), formatValue: (v) => `${v} paid` }]} label="Sign-ups per day" formatTime={day} formatValue={(v) => `${v} users`} tooltipNotes={(at) => [{ label: 'Visits', value: at === '2026-11-12' ? '90' : '-' }]} />);
    const box = await tooltipAt(container, 1);
    expect(box.querySelector('.lw-console-chart-tooltip-head')?.textContent).toBe('day 2026-11-12');
    expect(rowsOf(box)).toEqual([
      ['Sign-ups', '8 users'],
      ['Paid', '2 paid'],
      ['Visits', '90'],
    ]);
    expect((box.querySelector('[data-series="signups"] .lw-console-swatch') as HTMLElement).style.background).toBe(CHART_COLORS[0]);
  });

  it('draws the prior period as dashed lines and a mark as a dashed rule', () => {
    const prior = ROWS.map((r) => ({ ...r, signups: r.signups - 1 }));
    const { container } = render(<TimeSeries rows={ROWS} prior={prior} series={SERIES} label="Sign-ups per day" mark={{ at: '2026-11-12', label: 'Launch' }} />);
    expect(container.querySelectorAll('.lw-console-chart-prior path.recharts-line-curve')).toHaveLength(2);
    expect(container.querySelector('.recharts-reference-line line')?.getAttribute('stroke-dasharray')).toBe('4 4');
    expect(container.querySelector('.recharts-label')?.textContent).toBe('Launch');
  });

  it('names the prior period in the legend and gives its value in the tooltip box', async () => {
    const prior = ROWS.map((r) => ({ ...r, signups: r.signups - 1 }));
    const { container } = render(<TimeSeries rows={ROWS} prior={prior} series={SERIES.slice(0, 1)} label="Sign-ups per day" />);
    expect([...legendOf(container).querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Sign-ups', 'Prior period']);
    expect(rowsOf(await tooltipAt(container, 1))).toEqual([
      ['Sign-ups', '8'],
      ['Prior period', '7'],
    ]);
  });

  it('says loading while the read is out and draws the empty text for an empty range', () => {
    render(<TimeSeries rows={[]} series={SERIES} label="Revenue" loading />);
    expect(screen.getByRole('img', { name: 'Revenue: loading' }).querySelector('.lw-chart-skeleton--line')).not.toBeNull();
    cleanup();
    render(<TimeSeries rows={[]} series={SERIES} label="Revenue" emptyText="No revenue yet." />);
    expect(screen.getByRole('img', { name: 'Revenue: no data in this range' }).textContent).toBe('No revenue yet.');
  });
});

describe('ChartFrame', () => {
  it('takes the text measuring element of recharts out of the page when a chart leaves it', () => {
    const { unmount } = render(<TimeSeries rows={ROWS} series={SERIES} label="Sign-ups per day" />);
    unmount();
    expect(document.getElementById('recharts_measurement_span')).toBeNull();
  });

  it('draws the kit chart placeholder at the chart height with no visible text', () => {
    const { container } = render(<StackedBars rows={[]} series={SERIES} label="Orders" height={160} loading />);
    const figure = container.querySelector('figure.lw-console-chart') as HTMLElement;
    expect(figure.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('img', { name: 'Orders: loading' }).querySelector('.lw-chart-skeleton--bars')).not.toBeNull();
    expect((figure.querySelector('.lw-chart-skeleton__plot') as HTMLElement).style.height).toBe('160px');
    expect(figure.querySelectorAll('.lw-chart-skeleton__chip')).toHaveLength(SERIES.length);
    expect(figure.textContent).toBe('');
  });
});

describe('StackedBars', () => {
  it('stacks a bar per series and row and shows the column total in the tooltip box', async () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES} label="Orders" formatTime={day} />);
    expect(container.querySelectorAll('.lw-console-chart-bar .recharts-bar-rectangle')).toHaveLength(6);
    const box = await tooltipAt(container, 2);
    expect(box.querySelector('.lw-console-chart-tooltip-head')?.textContent).toBe('day 2026-11-13');
    expect(rowsOf(box)).toEqual([
      ['Sign-ups', '6'],
      ['Paid', '3'],
      ['Total', '9'],
    ]);
  });

  it('shades the column of the active point as a band as wide as its slot', async () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES} label="Orders" />);
    await tooltipAt(container, 1);
    const band = container.querySelector('path.recharts-tooltip-cursor.recharts-rectangle');
    // 600 px less the 56 px axis and the 8 px margin, over three rows.
    expect(Math.round(Number(band?.getAttribute('width')))).toBe(179);
  });

  it('labels round grid values and spread time labels with ticks', () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES} label="Orders" formatTime={day} ticks={{ y: 4, x: 2 }} />);
    const ticks = (axis: string): string[] => [...container.querySelectorAll(`text.lw-console-chart-tick[data-axis="${axis}"]`)].map((n) => n.textContent ?? '');
    // The tallest column holds 8 + 2 = 10.
    expect(ticks('y')).toEqual(['0', '5', '10']);
    expect(ticks('x')).toEqual(['day 2026-11-11', 'day 2026-11-13']);
  });

  it('draws grouped bars side by side with no total row', async () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES} label="Orders" grouped formatTime={day} />);
    const firstColumn = [...container.querySelectorAll('g.recharts-bar')].map((g) => g.querySelector('.recharts-bar-rectangle path')?.getAttribute('x'));
    expect(new Set(firstColumn).size).toBe(2);
    expect(rowsOf(await tooltipAt(container, 0)).map((r) => r[0])).toEqual(['Sign-ups', 'Paid']);
  });

  it('draws a line series on a right axis and toggles it from the legend', async () => {
    const rows = ROWS.map((r) => ({ ...r, cost: r.signups * 25 }));
    const { container } = render(<StackedBars rows={rows} series={SERIES.slice(0, 1)} label="Orders" line={{ series: { key: 'cost', label: 'Cost' }, formatValue: (v) => `$${v}` }} />);
    expect([...container.querySelectorAll('text.lw-console-chart-tick[data-axis="right"]')].length).toBeGreaterThan(1);
    expect(rowsOf(await tooltipAt(container, 0))).toEqual([
      ['Sign-ups', '4'],
      ['Cost', '$100'],
    ]);
    fireEvent.click(within(legendOf(container)).getByRole('button', { name: 'Cost' }));
    expect(container.querySelector('text.lw-console-chart-tick[data-axis="right"]')).toBeNull();
  });

  it('keeps the legend of one series a plain label', () => {
    const { container } = render(<StackedBars rows={ROWS} series={SERIES.slice(0, 1)} label="Orders" />);
    expect(within(legendOf(container)).queryByRole('button')).toBeNull();
    expect(legendOf(container).textContent).toBe('Sign-ups');
  });

  it('fills every day of the span and draws an empty slot as 0', () => {
    const span = { from: Date.parse('2026-11-10T00:00:00Z'), to: Date.parse('2026-11-14T00:00:00Z'), unit: 'day' as const };
    expect(fillSpan(ROWS.slice(1, 2), ['signups'], span)).toEqual([
      { at: '2026-11-10', signups: 0 },
      { at: '2026-11-11', signups: 0 },
      ROWS[1],
      { at: '2026-11-13', signups: 0 },
    ]);
    const { container } = render(<StackedBars rows={ROWS.slice(1, 2)} series={SERIES} label="Orders" span={span} formatTime={day} />);
    expect(container.querySelectorAll('text.lw-console-chart-tick[data-axis="x"]')).toHaveLength(4);
  });
});

describe('Sparkline', () => {
  it('draws one bare line with no legend and a tooltip box on its point', async () => {
    const { container } = render(<Sparkline rows={ROWS} series={SERIES[0] as (typeof SERIES)[0]} label="Sign-ups" formatTime={day} />);
    expect(container.querySelectorAll('path.recharts-line-curve')).toHaveLength(1);
    expect(container.querySelector('.lw-console-legend')).toBeNull();
    expect(rowsOf(await tooltipAt(container, 0))).toEqual([['Sign-ups', '4']]);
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

describe('timeText', () => {
  it('reads a day as its UTC day and a full time in the given zone', () => {
    expect(timeText('2026-11-12', 'Asia/Tokyo', 'en-US')).toBe('Nov 12, 2026');
    expect(timeText('2026-11-12T22:30:00Z', 'Asia/Tokyo', 'en-US')).toBe('Nov 13, 2026, 7:30 AM');
    expect(timeText('week 3', 'UTC', 'en-US')).toBe('week 3');
  });

  it('leaves the year out of the axis words', () => {
    expect(tickText('2026-11-12', 'Asia/Tokyo', 'en-US')).toBe('Nov 12');
    expect(tickText('2026-11-12T22:30:00Z', 'Asia/Tokyo', 'en-US')).toBe('Nov 13, 7:30 AM');
  });
});

describe('Compare', () => {
  it('shows a signed change with a trend icon, its sentence as a tooltip, and marks a bad rise', () => {
    render(<Compare current={130} prior={100} inverse />);
    const badge = screen.getByRole('button', { name: '+30.0% against the prior period' });
    expect(badge.getAttribute('data-trend')).toBe('up');
    expect(badge.getAttribute('data-good')).toBe('false');
    expect(badge.querySelector('svg.lw-console-compare-icon')).not.toBeNull();
    fireEvent.focus(badge);
    expect(screen.getByRole('tooltip').textContent).toBe('+30.0% against the prior period');
  });

  it('draws only the icon and the change when bare', () => {
    const { container } = render(<Compare current={90} prior={100} bare />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.textContent).toBe('-10.0%');
  });

  it('shows nothing against a prior of zero or for a change that reads 0.0%', () => {
    const { container } = render(
      <>
        <Compare current={5} prior={0} />
        <Compare current={100.01} prior={100} />
      </>,
    );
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
  });

  it('draws hairline cells with a live dot, a share sentence, muted values, lines and a below line', () => {
    const cells = [
      { key: 'reg', label: 'Registered', value: '300', live: true, secondary: ['12 today'] },
      { key: 'paid', label: 'Paid', value: '100', share: '33%', shareHint: '33% of Registered', below: 'vs last week' },
      { key: 'churn', label: 'Churned', value: '0', muted: true, hint: 'Counts cancelled plans' },
    ];
    const { container } = render(<StatStrip label="People" appearance="cells" cells={cells} />);
    const strip = screen.getByRole('group', { name: 'People' });
    expect(strip.getAttribute('data-look')).toBe('cells');
    expect(strip.closest('.lw-console-stat-box')).not.toBeNull();
    expect([...strip.querySelectorAll('.lw-console-stat-cell-label')].map((n) => n.textContent)).toEqual(['Registered', 'Paid', 'Churned']);
    expect(strip.querySelector('[data-key="reg"] .lw-console-live-dot')).not.toBeNull();
    expect(strip.querySelector('[data-key="reg"] .lw-console-stat-cell-line')?.textContent).toBe('12 today');
    expect(screen.getByRole('button', { name: '33% of Registered' }).textContent).toBe('33%');
    expect(strip.querySelector('[data-key="churn"] .lw-console-stat-cell-value')?.getAttribute('data-muted')).toBe('true');
    expect([...strip.querySelectorAll('.lw-console-stat-cell-below')].map((n) => n.textContent)).toEqual(['', 'vs last week', '']);
    expect(container.querySelector('[data-key="churn"] .lw-info-tooltip')).not.toBeNull();
  });

  it('becomes a titled card with its action in the head', () => {
    render(<StatStrip title="Network" action={<button type="button">Range</button>} appearance="cells" cells={[{ key: 'a', label: 'A', value: '1' }]} />);
    const card = screen.getByRole('region', { name: 'Network' });
    expect(within(card).getByRole('button', { name: 'Range' })).toBeTruthy();
    expect(card.querySelector('.lw-console-stat-box')).toBeNull();
    // The frame is the container that the column rules of the cells measure.
    expect(card.querySelector('.lw-console-stat-frame > .lw-console-stat-strip')).not.toBeNull();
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

  it('draws a calendar icon and keeps the label for assistive technology when ghost', () => {
    const { container } = render(<RangeSelect variant="ghost" value="7d" label="Orders range" onChange={() => undefined} />);
    const range = container.querySelector('.lw-console-range') as HTMLElement;
    expect(range.getAttribute('data-variant')).toBe('ghost');
    expect(range.querySelector('.lw-console-range-field > svg.lw-console-icon')).not.toBeNull();
    expect(screen.getByRole('combobox', { name: 'Orders range' })).toBeTruthy();
  });
});

describe('useRangePoll', () => {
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

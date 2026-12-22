// The custom range of the range select in jsdom: the list entry that opens the date range filter,
// the typed and the picked days, the UTC note, the range of a page in its URL, and the sentence of
// a counter over a custom range. The page facts fix the clock and the zone of the reader.
import { FactsProvider } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { type ConsoleRange, CounterGroup, createMemoryHistory, customRange, RangeSelect, type RangeSelectProps, RouterProvider, useRangeParam } from '../../../../src/react/index.mts';

afterEach(cleanup);

const NOW = Date.parse('2026-12-22T10:00:00Z');
const DECEMBER = customRange(Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 15));

function Reader({ zone = 'UTC', children }: { zone?: string; children: ReactNode }): ReactNode {
  return (
    <FactsProvider live={false} locale="en-GB" facts={{ now: NOW, timeZone: zone, viewport: 'desktop' }}>
      {children}
    </FactsProvider>
  );
}

function Harness({ first, zone, ...props }: { first: ConsoleRange; zone?: string } & Omit<RangeSelectProps, 'value' | 'onChange'>): ReactNode {
  const [range, setRange] = useState(first);
  return (
    <Reader {...(zone === undefined ? {} : { zone })}>
      <RangeSelect {...props} value={range} onChange={setRange} />
      <output>{range}</output>
    </Reader>
  );
}

const range = (): string | null => screen.getByRole('status').textContent;
const openCustom = (): HTMLElement => {
  fireEvent.change(screen.getByRole('combobox', { name: 'Range' }), { target: { value: 'custom' } });
  return screen.getByRole('dialog', { name: 'Range' });
};
const typeEnds = (panel: HTMLElement, from: string, to: string): void => {
  for (const [name, value] of [['From', from], ['To', to]] as const) {
    const field = within(panel).getByRole('textbox', { name });
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  }
};

describe.each(['field', 'ghost'] as const)('the custom range of the %s variant', (variant) => {
  it('opens the date range filter in place of the list and writes the UTC days on Apply', () => {
    render(<Harness first="7d" variant={variant} />);
    const panel = openCustom();
    expect(screen.queryByRole('combobox', { name: 'Range' })).toBeNull();
    typeEnds(panel, '01/12/2026', '14/12/2026');
    expect(range()).toBe('7d');
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(range()).toBe(DECEMBER);
    const trigger = screen.getByRole('button', { name: /^Range:.*1 Dec.*14 Dec 2026/ });
    expect(document.activeElement).toBe(trigger);
  });
});

describe('RangeSelect with a custom range', () => {
  it('keeps the old range on Cancel', () => {
    render(<Harness first="7d" />);
    const panel = openCustom();
    typeEnds(panel, '01/12/2026', '14/12/2026');
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    expect(range()).toBe('7d');
    expect(screen.getByRole('button', { name: /^Range:.*Last 7 days/ })).toBeTruthy();
  });

  it('goes back to a preset and to all time from the panel', () => {
    render(<Harness first={DECEMBER} />);
    const choose = (name: string): void => {
      fireEvent.click(screen.getByRole('button', { name: /^Range:/ }));
      const panel = screen.getByRole('dialog', { name: 'Range' });
      fireEvent.click(within(panel).getByRole('button', { name }));
      fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    };
    choose('Last 30 days');
    expect(range()).toBe('30d');
    choose('All time');
    expect(range()).toBe('all');
    choose('Last month');
    expect(range()).toBe('2026-11-01T00:00:00.000Z/2026-12-01T00:00:00.000Z');
  });

  it('offers the listed presets only, and no custom range when the read takes none', () => {
    const { rerender } = render(<Harness first="7d" ranges={['7d', '30d']} />);
    const options = (): string[] => within(screen.getByRole('combobox', { name: 'Range' })).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(options()).toEqual(['Last 7 days', 'Last 30 days', 'Custom range...']);
    rerender(<Harness first="7d" ranges={['7d', '30d']} custom={false} />);
    expect(options()).toEqual(['Last 7 days', 'Last 30 days']);
  });

  it('names UTC to a reader in another zone, in the list and in the panel, and not for all time', () => {
    render(<Harness first="7d" zone="Europe/Berlin" />);
    expect(screen.getByTitle('The days of this range are UTC days.').textContent).toBe('UTC');
    expect(within(openCustom()).getByText('Days in UTC')).toBeTruthy();
    cleanup();
    render(<Harness first="all" zone="Europe/Berlin" />);
    expect(screen.queryByText('UTC')).toBeNull();
    cleanup();
    render(<Harness first="7d" zone="UTC" />);
    expect(screen.queryByText('UTC')).toBeNull();
  });
});

function Page(): ReactNode {
  const [value, setValue] = useRangeParam('7d', { ranges: ['7d', '30d'] });
  return (
    <>
      <output>{value}</output>
      <button type="button" onClick={() => setValue(DECEMBER)}>
        custom
      </button>
      <button type="button" onClick={() => setValue('7d')}>
        first
      </button>
    </>
  );
}

describe('useRangeParam', () => {
  const show = (path: string) => {
    const history = createMemoryHistory(path);
    render(
      <RouterProvider history={history}>
        <Page />
      </RouterProvider>,
    );
    return () => new URLSearchParams(history.location().search);
  };

  it('writes a custom range into the URL beside the other keys, and the first range leaves it', () => {
    const search = show('/modals?open=a');
    fireEvent.click(screen.getByRole('button', { name: 'custom' }));
    expect([search().get('range'), search().get('open')]).toEqual([DECEMBER, 'a']);
    expect(range()).toBe(DECEMBER);
    fireEvent.click(screen.getByRole('button', { name: 'first' }));
    expect([search().has('range'), search().get('open')]).toEqual([false, 'a']);
  });

  it('reads a custom range and an offered preset, and ignores any other text', () => {
    show(`/modals?${new URLSearchParams({ range: DECEMBER })}`);
    expect(range()).toBe(DECEMBER);
    cleanup();
    show('/modals?range=30d');
    expect(range()).toBe('30d');
    for (const bad of ['90d', 'nonsense', '2026-12-15T00:00:00.000Z/2026-12-01T00:00:00.000Z']) {
      cleanup();
      show(`/modals?${new URLSearchParams({ range: bad })}`);
      expect(range()).toBe('7d');
    }
  });
});

describe('CounterGroup over a custom range', () => {
  const change = (value: ConsoleRange): string | null => {
    cleanup();
    render(<CounterGroup label="Orders" range={value} counters={[{ key: 'paid', label: 'Paid', value: 12, prior: 10 }]} />);
    return screen.getByRole('button', { name: /against/ }).getAttribute('aria-label');
  };

  it('names the length of the range in the sentence of a change', () => {
    expect(change(DECEMBER)).toContain('against the 14 days before');
    expect(change(customRange(Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 2)))).toContain('against the day before');
  });
});

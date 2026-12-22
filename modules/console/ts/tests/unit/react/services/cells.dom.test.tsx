// The cells that open a record, list tags or explain their value in a tooltip.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type CellKind, type CellOptions, english, renderCell } from '../../../../src/react/index.mts';

afterEach(cleanup);

interface Row {
  id: string;
}

const ROW: Row = { id: 'r1' };
/** 20:05:09 UTC, so the seconds show only in the exact time. */
const AT = Date.UTC(2026, 11, 17, 20, 5, 9);

function mount(kind: CellKind, value: unknown, opts: CellOptions<Row> = {}): { rowClicks: number } {
  const seen = { rowClicks: 0 };
  render(
    <div
      onClick={() => {
        seen.rowClicks += 1;
      }}
    >
      {renderCell(kind, value, ROW, { locale: 'en-US', ...opts }, english)}
    </div>,
  );
  return seen;
}

describe('renderCell', () => {
  it('opens the record from a copy cell without a click on the row', () => {
    const opened: string[] = [];
    const seen = mount('copy', 'key_1', { onOpen: (row) => opened.push(row.id) });
    fireEvent.click(screen.getByRole('button', { name: 'key_1' }));
    expect([opened, seen.rowClicks]).toEqual([['r1'], 0]);
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  it('draws one chip per tag of a tag cell', () => {
    mount('tag', ['vip', 'beta']);
    expect([...document.querySelectorAll('.lw-tag-chip')].map((chip) => chip.textContent)).toEqual(['vip', 'beta']);
  });

  it('shows a dash for a tag cell with no tag', () => {
    mount('tag', []);
    expect(screen.getByText('-').className).toBe('lw-console-cell-blank');
  });

  it('explains an amount in a tooltip on focus', () => {
    mount('money', 12.5, { currency: 'USD', detail: () => 'Fee $0.50, tax $2.00' });
    fireEvent.focus(screen.getByText('$12.50'));
    expect(screen.getByRole('tooltip').textContent).toBe('Fee $0.50, tax $2.00');
  });

  it.each(['date', 'datetime', 'relative'] as const)('shows the exact time of a %s cell in a tooltip', (kind) => {
    mount(kind, new Date(AT).toISOString(), { timeZone: 'UTC', now: () => AT + 3_600_000 });
    fireEvent.focus(document.querySelector('time')?.parentElement as HTMLElement);
    expect(screen.getByRole('tooltip').textContent?.replace(/\s/g, ' ')).toBe('Dec 17, 2026, 8:05:09 PM UTC');
  });
});

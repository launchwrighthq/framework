import { describe, expect, it } from 'vitest';
import { ACTIONS_WIDTH, columnWidths, HEADER_PADDING, headerEstimate, KIND_MIN_WIDTH, minWidthOf, TEXT_MAX_WIDTH } from '../../../../src/react/services/grid-widths.mts';

describe('minWidthOf', () => {
  it('takes the minimum of the kind for a short header', () => {
    expect([minWidthOf({ kind: 'text', header: 10 }), minWidthOf({ kind: 'id', header: 10 }), minWidthOf({ kind: 'date', header: 10 }), minWidthOf({ kind: 'money', header: 10 })]).toEqual([
      KIND_MIN_WIDTH.text,
      KIND_MIN_WIDTH.id,
      KIND_MIN_WIDTH.date,
      KIND_MIN_WIDTH.money,
    ]);
  });

  it('never goes below the header text and its padding', () => {
    expect(minWidthOf({ kind: 'number', header: 120, minWidth: 48 })).toBe(120 + HEADER_PADDING);
  });

  it('adds the measured header padding in place of the default', () => {
    // A product CSS with `padding: 0 8px` on the header cell gives 16 px; 120.4 + 16 rounds up to 137.
    expect(minWidthOf({ kind: 'number', header: 120.4, minWidth: 48, padding: 16 })).toBe(137);
    expect(columnWidths([{ header: 120, width: 72, padding: 16 }], 0).widths).toEqual([136]);
  });
});

describe('columnWidths', () => {
  it('shares the free width equally between two unsized text columns', () => {
    const { widths } = columnWidths([{ header: 30 }, { header: 90 }], 701);
    expect(Math.abs((widths[0] as number) - (widths[1] as number))).toBeLessThanOrEqual(1);
    expect((widths[0] as number) + (widths[1] as number)).toBe(701);
  });

  it('gives all the free width to a grow column and keeps the others at their minimum', () => {
    const specs = [{ header: 30, grow: true }, { header: 30 }, { header: 30, kind: 'status' as const, width: 220 }];
    const { widths, total } = columnWidths(specs, 1200, ACTIONS_WIDTH);
    expect(widths).toEqual([1200 - ACTIONS_WIDTH - KIND_MIN_WIDTH.text - 220, KIND_MIN_WIDTH.text, 220]);
    expect(total).toBe(1200);
  });

  it('stops an unsized text column at the text maximum and gives the rest to a date column', () => {
    const { widths } = columnWidths([{ header: 30 }, { header: 30, kind: 'date' }], 1400);
    expect(widths).toEqual([TEXT_MAX_WIDTH, 1400 - TEXT_MAX_WIDTH]);
  });

  it('leaves the table narrower than the box when every unsized column is at its maximum', () => {
    expect(columnWidths([{ header: 30 }, { header: 30 }], 2000).total).toBe(2 * TEXT_MAX_WIDTH);
  });

  it('keeps the minimums when they do not fit, so the table scrolls', () => {
    const { total } = columnWidths([{ header: 30 }, { header: 30 }, { header: 30 }], 300);
    expect(total).toBe(3 * KIND_MIN_WIDTH.text);
  });

  it('widens a sized column that is narrower than its header', () => {
    const header = headerEstimate('Actions taken');
    expect(columnWidths([{ header, width: 72 }], 0).widths).toEqual([header + HEADER_PADDING]);
  });
});

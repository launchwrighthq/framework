// A cut cell of the DataGrid shows its full value in the kit tooltip after a hover of 500 ms; a
// cell that fits shows none. jsdom lays out nothing, so each line is 10 px per character in a
// 100 px box.
import { fakeTimers } from '@launchwrighthq/testing';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CellLines, CUT_TOOLTIP_MS, CutText } from '../../../../src/react/index.mts';

const LONG = 'a value of forty characters, cut in a box';

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return (this.textContent ?? '').length * 10;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 100 });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

async function hover(text: string, ms: number): Promise<void> {
  fireEvent.mouseEnter(screen.getByText(text));
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

describe('CutText', () => {
  it('shows the full value of a cut cell after 500 ms of hover', async () => {
    fakeTimers();
    render(<CutText text={LONG} />);
    await hover(LONG, CUT_TOOLTIP_MS - 1);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('tooltip').textContent).toBe(LONG);
    fireEvent.mouseLeave(screen.getByText(LONG, { selector: '.lw-console-cut-text' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows no tooltip for a value that fits its cell', async () => {
    fakeTimers();
    render(<CutText text="short" />);
    await hover('short', CUT_TOOLTIP_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('CellLines', () => {
  it('cuts each line of a two-line cell on its own', async () => {
    fakeTimers();
    render(<CellLines lines={['Ann', LONG]} />);
    await hover('Ann', CUT_TOOLTIP_MS);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await hover(LONG, CUT_TOOLTIP_MS);
    expect(screen.getByRole('tooltip').textContent).toBe(LONG);
  });
});

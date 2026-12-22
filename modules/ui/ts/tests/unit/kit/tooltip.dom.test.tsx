import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLACEMENT_MARGIN, TOOLTIP_GAP } from '../../../src/services/placement.mts';
import { kitsOf, press } from '../../support/kits.mts';
import { type Box, placed, setRect, setViewport } from '../../support/layout.mts';
import { cases as reactCases } from '../../support/react/tooltip.tsx';
import { cases as solidCases } from '../../support/solid/tooltip.tsx';

const BUBBLE = { left: 0, top: 0, width: 100, height: 25 };
const MIDDLE = { left: 400, top: 300, width: 60, height: 32 };

let container: HTMLElement;
let unmount: (() => void) | undefined;
let resetViewport: () => void;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  resetViewport = setViewport(1000, 800);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  resetViewport();
  container.remove();
});

const bubble = (): HTMLElement => container.querySelector('[role="tooltip"]') as HTMLElement;
const button = (): HTMLElement => container.querySelector('button') as HTMLElement;

async function fire(target: EventTarget, type: string, pointerType?: string): Promise<void> {
  await act(async () => {
    const event = new MouseEvent(type, { bubbles: true });
    if (pointerType !== undefined) Object.defineProperty(event, 'pointerType', { value: pointerType });
    target.dispatchEvent(event);
  });
}

/** The events of a tap, in the order that a touch browser sends them. The hover comes on the first tap only. */
async function tap(target: HTMLElement, first: boolean): Promise<void> {
  await fire(target, 'pointerdown', 'touch');
  if (first) {
    await fire(target, 'mouseover');
    await act(async () => target.focus());
  }
  await fire(target, 'click');
  // Chrome moves its emulated mouse off the trigger after the click.
  await fire(target, 'mouseout');
}

/** Focuses the trigger at `box` and answers the place of the bubble. */
async function placeAt(box: Box): Promise<[number, number, string | undefined]> {
  setRect(button(), box);
  setRect(bubble(), BUBBLE);
  await act(async () => button().focus());
  await placed();
  return [Number.parseFloat(bubble().style.left), Number.parseFloat(bubble().style.top), bubble().dataset.side];
}

describe.each(kitsOf(solidCases, reactCases))('Tooltip (%s kit)', (_kit, mount) => {
  it('sits centered on top of its trigger, and flips below at the top edge', async () => {
    unmount = await mount('top', container);
    expect(await placeAt(MIDDLE)).toEqual([380, 300 - TOOLTIP_GAP - BUBBLE.height, 'above']);
    await act(async () => button().blur());
    expect(bubble().hidden).toBe(true);
    expect(await placeAt({ ...MIDDLE, top: 4 })).toEqual([380, 36 + TOOLTIP_GAP, 'below']);
  });

  it('takes the requested side and keeps the margin of the viewport', async () => {
    unmount = await mount('right', container);
    expect(await placeAt(MIDDLE)).toEqual([460 + TOOLTIP_GAP, 304, 'right']);
    await act(async () => button().blur());
    expect(await placeAt({ ...MIDDLE, left: 930 })).toEqual([930 - TOOLTIP_GAP - BUBBLE.width, 304, 'left']);
    unmount();
    unmount = await mount('top', container);
    expect((await placeAt({ ...MIDDLE, left: 940 }))[0]).toBe(1000 - PLACEMENT_MARGIN - BUBBLE.width);
  });

  it('opens on hover, and Escape closes it while the focus is elsewhere', async () => {
    unmount = await mount('top', container);
    await fire(button(), 'mouseover');
    // Solid listens for mouseenter itself, and React derives it from mouseover.
    await act(async () => void button().dispatchEvent(new MouseEvent('mouseenter')));
    expect(bubble().hidden).toBe(false);
    await press('Escape');
    expect(bubble().hidden).toBe(true);
  });

  it('opens on a tap, and a second tap or a press outside closes it', async () => {
    unmount = await mount('info', container);
    await tap(button(), true);
    expect(bubble().hidden).toBe(false);
    await tap(button(), false);
    expect(bubble().hidden).toBe(true);
    await tap(button(), false);
    expect(bubble().hidden).toBe(false);
    await fire(document.body, 'pointerdown', 'touch');
    expect(bubble().hidden).toBe(true);
  });

  it('keeps the tooltip closed on a mouse click after Escape', async () => {
    unmount = await mount('top', container);
    await act(async () => button().focus());
    await press('Escape');
    await fire(button(), 'pointerdown', 'mouse');
    await fire(button(), 'click');
    expect(bubble().hidden).toBe(true);
  });

  it('draws no bubble for an empty text', async () => {
    unmount = await mount('empty', container);
    await act(async () => button().focus());
    expect(bubble().hidden).toBe(true);
  });

  it('shows the full text of a line on a tap only when the line is cut', async () => {
    unmount = await mount('overflow', container);
    const line = container.querySelector('.lw-overflow-text') as HTMLElement;
    await tap(line, false);
    expect(bubble().hidden).toBe(true);
    Object.defineProperty(line, 'scrollWidth', { configurable: true, value: 300 });
    await tap(line, false);
    expect([bubble().hidden, bubble().textContent]).toEqual([false, 'A long name']);
  });
});

describe.each(kitsOf(solidCases, reactCases))('Popover (%s kit)', (_kit, mount) => {
  it('takes the requested side and edge, and its trigger names it', async () => {
    unmount = await mount('popoverEnd', container);
    const panel = container.querySelector('[role="dialog"]') as HTMLElement;
    setRect(button(), MIDDLE);
    setRect(panel, { ...BUBBLE, width: 240, height: 160 });
    await act(async () => button().click());
    await placed();
    expect([panel.style.left, panel.style.top, panel.dataset.side, panel.dataset.align]).toEqual(['220px', '136px', 'above', 'end']);
    expect(panel.getAttribute('aria-labelledby')).toBe(button().id);
  });
});

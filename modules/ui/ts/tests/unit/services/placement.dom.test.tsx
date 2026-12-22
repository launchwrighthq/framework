import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLACEMENT_GAP, PLACEMENT_MARGIN, placePanel, type PlacementOptions, pointAnchor } from '../../../src/services/placement.mts';
import { type Box, placed, setRect, setViewport } from '../../support/layout.mts';

const VIEW = { width: 1000, height: 800 };
const PANEL = { left: 0, top: 0, width: 200, height: 120 };
const MIDDLE = { left: 400, top: 300, width: 80, height: 32 };

let anchor: HTMLElement;
let panel: HTMLElement;
let undo: Array<() => void>;

beforeEach(() => {
  anchor = document.createElement('button');
  panel = document.createElement('div');
  document.body.append(anchor, panel);
  setRect(panel, PANEL);
  undo = [setViewport(VIEW.width, VIEW.height)];
});

afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
  anchor.remove();
  panel.remove();
});

/** Shows the panel at an anchor box. Answers its left, its top, its side and its edge. */
async function show(box: Box, options?: PlacementOptions): Promise<[number, number, string | undefined, string | undefined]> {
  setRect(anchor, box);
  undo.push(placePanel(anchor, panel, options));
  await placed();
  return [Number.parseFloat(panel.style.left), Number.parseFloat(panel.style.top), panel.dataset.side, panel.dataset.align];
}

describe('placePanel', () => {
  it('puts the panel below the anchor at its start edge by default', async () => {
    expect(await show(MIDDLE)).toEqual([400, 332 + PLACEMENT_GAP, 'below', 'start']);
    expect(panel.style.position).toBe('fixed');
  });

  it.each([
    ['top', 'start', [400, 176, 'above', 'start']],
    ['bottom', 'end', [280, 336, 'below', 'end']],
    ['bottom', 'center', [340, 336, 'below', 'center']],
    ['right', 'start', [484, 300, 'right', 'start']],
    ['left', 'center', [196, 256, 'left', 'center']],
  ] as const)('takes the requested side %s and edge %s', async (side, align, place) => {
    expect(await show(MIDDLE, { side, align })).toEqual(place);
  });

  it('flips to the other side when the requested side has no room', async () => {
    expect(await show({ ...MIDDLE, top: 740 })).toEqual([400, 740 - PLACEMENT_GAP - PANEL.height, 'above', 'start']);
  });

  it('moves an aligned panel along its anchor by the offset', async () => {
    expect(await show(MIDDLE, { side: 'right', align: 'start', alignOffset: -30 })).toEqual([484, 270, 'right', 'start']);
  });

  it('goes below its anchor when neither side of a narrow viewport has room', async () => {
    undo.push(setViewport(360, 800));
    expect(await show({ left: 100, top: 300, width: 160, height: 32 }, { side: 'right', align: 'start' })).toEqual([100, 336, 'below', 'start']);
  });

  it('shifts a panel that overflows to the margin of the viewport', async () => {
    expect(await show({ ...MIDDLE, left: 2, width: 20 }, { align: 'center' })).toEqual([PLACEMENT_MARGIN, 336, 'below', 'center']);
  });

  it('keeps the panel in the viewport when neither side has room', async () => {
    setRect(panel, { ...PANEL, height: 700 });
    const [, top] = await show(MIDDLE);
    expect(top).toBeGreaterThanOrEqual(PLACEMENT_MARGIN);
    expect(top + 700).toBeLessThanOrEqual(VIEW.height - PLACEMENT_MARGIN);
  });

  it('makes the panel as wide as the anchor on request', async () => {
    await show({ ...MIDDLE, width: 260 }, { matchWidth: true });
    expect(panel.style.minWidth).toBe('260px');
  });

  it('follows a resize until the cleanup', async () => {
    await show(MIDDLE);
    setRect(anchor, { ...MIDDLE, top: 100 });
    window.dispatchEvent(new Event('resize'));
    await placed();
    expect(panel.style.top).toBe('136px');

    undo.pop()?.();
    setRect(anchor, MIDDLE);
    window.dispatchEvent(new Event('resize'));
    await placed();
    expect(panel.style.top).toBe('136px');
  });

  it('puts the panel at a point of an area, and moves it with the area', async () => {
    setRect(anchor, MIDDLE);
    undo.push(placePanel(pointAnchor(anchor, { x: 420, y: 310 }), panel));
    await placed();
    expect([panel.style.left, panel.style.top]).toEqual(['420px', `${310 + PLACEMENT_GAP}px`]);
    setRect(anchor, { ...MIDDLE, top: 200 });
    window.dispatchEvent(new Event('resize'));
    await placed();
    expect(panel.style.top).toBe(`${210 + PLACEMENT_GAP}px`);
  });
});

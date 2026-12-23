// The place of a floating panel at its anchor: a menu, a popover, a tooltip, a list box or a date panel.
// The top layer replaces a portal: no parent clips the panel, it sits above a modal dialog, and it stays in the theme root and in the focus trap.
import { autoUpdate, computePosition, flip, offset, type Placement, type ReferenceElement, shift } from '@floating-ui/dom';

/** The space between the anchor and the panel, in px. */
export const PLACEMENT_GAP = 4;
/** The space between a trigger and its tooltip, in px. */
export const TOOLTIP_GAP = 6;
/** The space that the panel keeps from each viewport edge, in px. */
export const PLACEMENT_MARGIN = 8;

export type PlacementSide = 'top' | 'right' | 'bottom' | 'left';
export type PlacementAlign = 'start' | 'center' | 'end';

export interface PlacementOptions {
  /** The side of the anchor to try first. The panel flips when the side has no room. Default `bottom`. */
  side?: PlacementSide | undefined;
  /** The edge of the anchor that the panel lines up with. Default `start`. */
  align?: PlacementAlign | undefined;
  /** Default `PLACEMENT_GAP`. */
  gap?: number | undefined;
  /** Moves the panel along the anchor from its `start` or `end` edge, in px. Default 0. */
  alignOffset?: number | undefined;
  /** Makes the panel at least as wide as the anchor, such as the list of a select. */
  matchWidth?: boolean | undefined;
}

/** The value of `data-side`. It names the vertical sides `below` and `above`. */
const SIDE_NAMES: Record<PlacementSide, string> = { top: 'above', right: 'right', bottom: 'below', left: 'left' };

/** The nearest whole device pixel, so the text of a centered panel stays sharp. */
function devicePixel(value: number): number {
  const ratio = window.devicePixelRatio || 1;
  return Math.round(value * ratio) / ratio;
}

/** An anchor at a point of `area`, such as the place of a right click. It moves with `area`. */
export function pointAnchor(area: Element, point: { x: number; y: number }): ReferenceElement {
  const start = area.getBoundingClientRect();
  const x = point.x - start.left;
  const y = point.y - start.top;
  return {
    contextElement: area,
    getBoundingClientRect: () => {
      const { left, top } = area.getBoundingClientRect();
      const at = { x: left + x, y: top + y };
      return { ...at, width: 0, height: 0, left: at.x, right: at.x, top: at.y, bottom: at.y };
    },
  };
}

/** Writes the place of `panel` once. `live` is false after the cleanup, and then nothing moves. */
async function place(anchor: ReferenceElement, panel: HTMLElement, options: PlacementOptions, live: () => boolean): Promise<void> {
  const { side = 'bottom', align = 'start', gap = PLACEMENT_GAP, alignOffset = 0, matchWidth = false } = options;
  if (matchWidth) {
    panel.style.boxSizing = 'border-box';
    panel.style.minWidth = `${anchor.getBoundingClientRect().width}px`;
  }
  const centered = align === 'center';
  const beside = side === 'left' || side === 'right';
  const placement: Placement = centered ? side : `${side}-${align}`;
  const at = await computePosition(anchor, panel, {
    placement,
    strategy: 'fixed',
    middleware: [
      offset({ mainAxis: gap, alignmentAxis: alignOffset }),
      // A centered panel shifts along its side, so only the side itself decides its flip. A panel
      // beside an anchor with no room on either side, as on a phone, goes below or above it.
      flip({ padding: PLACEMENT_MARGIN, crossAxis: !centered, fallbackAxisSideDirection: beside ? 'end' : 'none' }),
      shift({ padding: PLACEMENT_MARGIN, crossAxis: true }),
    ],
  });
  if (!live()) return;
  const [taken, edge] = at.placement.split('-') as [PlacementSide, PlacementAlign | undefined];
  panel.style.left = `${devicePixel(at.x)}px`;
  panel.style.top = `${devicePixel(at.y)}px`;
  panel.dataset.side = SIDE_NAMES[taken];
  panel.dataset.align = edge ?? 'center';
}

/**
 * Shows `panel` in the top layer at `anchor` and follows each scroll and resize. Call it after the
 * panel is in the document and has no `hidden` attribute. The panel gets `data-side` (`below`,
 * `above`, `left` or `right`) and `data-align` for the sides it took. The returned call stops the
 * moves and takes the panel out of the top layer.
 */
export function placePanel(anchor: ReferenceElement, panel: HTMLElement, options: PlacementOptions = {}): () => void {
  // From the corner of the viewport, a focus call before the first place scrolls nothing.
  Object.assign(panel.style, { position: 'fixed', top: '0px', left: '0px', right: 'auto', bottom: 'auto', margin: '0px' });
  // jsdom applies the `[popover]` style without the API, which hides the panel. So the API sets the attribute.
  const layer = typeof panel.showPopover === 'function';
  if (layer) {
    panel.setAttribute('popover', 'manual');
    panel.showPopover();
  }
  let live = true;
  const stop = autoUpdate(anchor, panel, () => void place(anchor, panel, options, () => live));
  return () => {
    live = false;
    stop();
    if (!layer) return;
    // A removed element leaves the top layer by itself, and hidePopover throws on it.
    if (panel.isConnected) panel.hidePopover();
    panel.removeAttribute('popover');
  };
}

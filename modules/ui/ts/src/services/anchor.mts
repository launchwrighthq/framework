// The place of a floating panel at its trigger: the menu list and the popover panel of both kits.
// The panel shows in the top layer (popover API) with `position: fixed`, so no `overflow` box and
// no transformed ancestor clips it. A browser without the popover API keeps `position: fixed`.

/** The space between the trigger and the panel, in px. */
export const ANCHOR_GAP = 4;
/** The space that the panel keeps from each viewport edge, in px. */
export const ANCHOR_MARGIN = 8;

export interface AnchorBox {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface AnchorSize {
  width: number;
  height: number;
}

/** The fixed position of the panel and the sides it took. */
export interface AnchorPlace {
  top: number;
  left: number;
  side: 'below' | 'above';
  align: 'start' | 'end';
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/**
 * The position of a panel of size `panel` at `trigger` in a viewport of size `view`. The panel
 * goes below the trigger at its left edge. It aligns to the right edge of the trigger when it
 * would cross the right viewport edge, and goes above when it would cross the bottom and the
 * trigger has more space above. It stays `ANCHOR_MARGIN` from each viewport edge.
 */
export function anchorPlace(trigger: AnchorBox, panel: AnchorSize, view: AnchorSize): AnchorPlace {
  const fitsStart = trigger.left + panel.width <= view.width - ANCHOR_MARGIN;
  const left = clamp(fitsStart ? trigger.left : trigger.right - panel.width, ANCHOR_MARGIN, view.width - ANCHOR_MARGIN - panel.width);
  const below = trigger.bottom + ANCHOR_GAP;
  const spaceBelow = view.height - ANCHOR_MARGIN - trigger.bottom;
  const spaceAbove = trigger.top - ANCHOR_MARGIN;
  const above = below + panel.height > view.height - ANCHOR_MARGIN && spaceAbove > spaceBelow;
  const top = above ? trigger.top - ANCHOR_GAP - panel.height : below;
  return { top: Math.max(ANCHOR_MARGIN, top), left, side: above ? 'above' : 'below', align: fitsStart ? 'start' : 'end' };
}

/** The viewport size without the scroll bars. jsdom gives 0 for the client size, so it falls back to the window. */
function viewSize(): AnchorSize {
  const root = document.documentElement;
  return { width: root.clientWidth || window.innerWidth, height: root.clientHeight || window.innerHeight };
}

/** Moves `panel` to its place at `trigger`, and marks the sides it took in `data-side` and `data-align`. */
export function placeAnchored(trigger: Element, panel: HTMLElement): AnchorPlace {
  const place = anchorPlace(trigger.getBoundingClientRect(), panel.getBoundingClientRect(), viewSize());
  panel.style.top = `${place.top}px`;
  panel.style.left = `${place.left}px`;
  panel.dataset.side = place.side;
  panel.dataset.align = place.align;
  return place;
}

/**
 * Shows `panel` in the top layer at `trigger` and moves it on each scroll and resize. The panel
 * needs no `hidden` attribute. The returned call stops the moves and takes the panel out of the
 * top layer. The `popover` attribute is set here, only where the API exists: a document without
 * the API, such as jsdom, applies the `[popover]` style and hides the panel.
 */
export function anchorPanel(trigger: Element, panel: HTMLElement): () => void {
  const layer = typeof panel.showPopover === 'function';
  if (layer) {
    panel.setAttribute('popover', 'manual');
    panel.showPopover();
  }
  const place = (): void => {
    placeAnchored(trigger, panel);
  };
  place();
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  return () => {
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    if (!layer) return;
    // A removed element leaves the top layer by itself, and hidePopover throws on it.
    if (panel.isConnected) panel.hidePopover();
    panel.removeAttribute('popover');
  };
}

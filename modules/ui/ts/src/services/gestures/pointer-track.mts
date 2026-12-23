// The pointer events of one drag, for every gesture binder. It follows one finger or the mouse
// button, keeps the browser from scrolling a drag that a gesture claimed, and drops the click
// that ends a drag. One pointer has one owner: the first gesture that claims it.

/** A pause of this time forgets the speed of a drag, in ms. */
export const REST_MS = 80;

export interface PointerSample {
  readonly x: number;
  readonly y: number;
  /** `event.timeStamp`, in ms. */
  readonly time: number;
}

/**
 * What a gesture does with a move. `watch`: too early to say. `hold`: too early, and the browser
 * must not start a scroll. `claim`: the drag is its own. `drop`: the drag is not for it.
 */
export type GestureMove = 'watch' | 'hold' | 'claim' | 'drop';

export interface PointerTrack {
  /** The pointer came down. False leaves it alone. */
  press(sample: PointerSample, event: PointerEvent): boolean;
  move(sample: PointerSample): GestureMove;
  /** The pointer of a claimed drag lifted. */
  release(): void;
  /** The browser took the pointer of a claimed drag, or the drag was dropped. */
  cancel(): void;
}

/** Controls that use the drag themselves. `data-lw-no-drag` marks another one. */
const OWN_DRAG = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-lw-no-drag]';

/** The owner of each pointer that a gesture claimed. */
const owners = new Map<number, object>();

const sampleOf = (event: PointerEvent): PointerSample => ({ x: event.clientX, y: event.clientY, time: event.timeStamp });

/** Drops the click that the browser fires after a drag. It comes at once, or never. */
function dropClick(node: HTMLElement): void {
  const drop = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  node.addEventListener('click', drop, { capture: true });
  setTimeout(() => node.removeEventListener('click', drop, { capture: true }), 0);
}

/** Marks `node` as dragged and stops the text selection in it. Returns the call that puts both back. */
function markDragged(node: HTMLElement): () => void {
  const { userSelect } = node.style;
  node.dataset['dragging'] = '';
  node.style.userSelect = 'none';
  node.ownerDocument.getSelection()?.removeAllRanges();
  return () => {
    delete node.dataset['dragging'];
    node.style.userSelect = userSelect;
  };
}

/** Follows each press on `node`. A claimed drag puts `data-dragging` on it. Returns the stop call. */
export function trackPointer(node: HTMLElement, track: PointerTrack): () => void {
  const self = {};
  let pointer: number | null = null;
  let held = false;
  let last = 0;
  let unmark: (() => void) | null = null;

  /** Ends the press. True when the drag was claimed. */
  const finish = (): boolean => {
    window.removeEventListener('pointermove', moved, true);
    window.removeEventListener('pointerup', lifted, true);
    window.removeEventListener('pointercancel', stopped, true);
    if (pointer !== null && owners.get(pointer) === self) owners.delete(pointer);
    const claimed = unmark !== null;
    unmark?.();
    unmark = null;
    pointer = null;
    held = false;
    return claimed;
  };
  const cancel = (): void => {
    if (finish()) track.cancel();
  };

  function moved(event: PointerEvent): void {
    if (pointer === null || event.pointerId !== pointer) return;
    const owner = owners.get(pointer);
    // A mouse button that lifted outside the window sends no pointerup.
    const lost = event.pointerType === 'mouse' && event.buttons === 0;
    const answer = lost || (owner !== undefined && owner !== self) ? 'drop' : track.move(sampleOf(event));
    if (answer === 'drop') {
      cancel();
      return;
    }
    held = answer !== 'watch';
    last = event.timeStamp;
    if (answer !== 'claim' || unmark !== null) return;
    owners.set(pointer, self);
    unmark = markDragged(node);
  }
  function lifted(event: PointerEvent): void {
    if (event.pointerId !== pointer) return;
    // A finger that rests before it lifts sends no move, so the gesture learns here that its speed is gone.
    if (unmark !== null && event.timeStamp - last >= REST_MS) track.move(sampleOf(event));
    if (!finish()) return;
    dropClick(node);
    track.release();
  }
  function stopped(event: PointerEvent): void {
    if (event.pointerId === pointer) cancel();
  }
  const pressed = (event: PointerEvent): void => {
    if (pointer !== null || !event.isPrimary || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest(OWN_DRAG) !== null) return;
    if (!track.press(sampleOf(event), event)) return;
    pointer = event.pointerId;
    window.addEventListener('pointermove', moved, true);
    window.addEventListener('pointerup', lifted, true);
    window.addEventListener('pointercancel', stopped, true);
  };
  // The pointer event of a move comes before its touch event, so `held` is current here.
  const touched = (event: TouchEvent): void => {
    if (held && event.cancelable) event.preventDefault();
  };
  node.addEventListener('pointerdown', pressed);
  node.addEventListener('touchmove', touched, { passive: false });
  return () => {
    cancel();
    node.removeEventListener('pointerdown', pressed);
    node.removeEventListener('touchmove', touched);
  };
}

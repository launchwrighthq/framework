// The state machines of the overlays: the open state of a popover, the tooltip, and the Escape
// and Tab rule of every open overlay.
import { focusFirst, trapTab } from '../focus.mts';
import { isTopOverlay } from '../overlay-stack.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

export interface DisclosureProps {
  /** The state when the parent owns it. */
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
}

/** A panel that opens and closes, such as a popover. The parent `open` wins over the own state. */
export class DisclosureMachine extends KitMachine<{ own: boolean }> {
  constructor(private readonly props: () => DisclosureProps) {
    super({ own: false });
  }

  shown(): boolean {
    return this.props().open ?? this.state().own;
  }

  setOpen(next: boolean): void {
    this.set({ own: next });
    this.props().onOpenChange?.(next);
  }

  toggle(): void {
    this.setOpen(!this.shown());
  }

  readonly close = (): void => this.setOpen(false);
}

/**
 * A tooltip: it shows on hover, focus and a tap when `when` allows it, and hides on leave, blur,
 * Escape and a second tap.
 */
export class TooltipMachine extends KitMachine<{ open: boolean }> {
  /** The state when the finger came down. Null: the last press was not a touch. */
  private pressed: boolean | null = null;
  private touch = false;

  constructor(private readonly when: () => (() => boolean) | undefined) {
    super({ open: false });
  }

  readonly show = (): void => {
    const when = this.when();
    this.set({ open: when ? when() : true });
  };

  readonly hide = (): void => this.set({ open: false });

  /** The pointer left the trigger. A browser also sends a leave right after a tap, which must not hide the text. */
  readonly leave = (): void => {
    if (!this.touch) this.hide();
  };

  /** The kind of the pointer that comes over the trigger or goes out. It comes before the enter and the leave. */
  pointer(pointerType: string): void {
    this.touch = pointerType === 'touch';
  }

  /** The pointer came down on the trigger. */
  press(pointerType: string): void {
    this.pointer(pointerType);
    this.pressed = pointerType === 'touch' ? this.state().open : null;
  }

  /** The click on the trigger. The browser fires hover and focus before it, so the press holds the state. */
  tap(): void {
    if (this.pressed === null) return;
    if (this.pressed) this.hide();
    else this.show();
    this.pressed = null;
  }

  /** Escape hides the tooltip and leaves the key to the page. */
  key(key: string): KeyOutcome {
    if (key === 'Escape') this.hide();
    return 'ignored';
  }
}

/**
 * The key rule of an open overlay: Escape closes the newest overlay only, and Tab and Shift+Tab
 * stay inside a modal panel.
 */
export function overlayKey(event: { key: string; shiftKey: boolean }, dismiss: () => void, panel: HTMLElement | null | undefined, opts: { modal: boolean }): KeyOutcome {
  if (event.key === 'Escape') {
    if (!isTopOverlay(dismiss)) return 'ignored';
    dismiss();
    return 'consumed';
  }
  return opts.modal && panel && trapTab(event, panel) ? 'handled' : 'ignored';
}

/** The rule of the newest modal overlay for a key that no element has: Escape closes it, and Tab takes the focus back in. */
export function lostOverlayKey(event: { key: string }, dismiss: () => void, panel: HTMLElement): KeyOutcome {
  if (!isTopOverlay(dismiss)) return 'ignored';
  if (event.key === 'Escape') dismiss();
  else if (event.key === 'Tab') focusFirst(panel);
  else return 'ignored';
  return 'consumed';
}

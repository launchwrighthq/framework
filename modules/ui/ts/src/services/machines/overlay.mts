// The state machines of the overlays: the open state of a popover, the tooltip, and the Escape
// and Tab rule of every open overlay.
import { trapTab } from '../focus.mts';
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

/** A tooltip: it shows on hover and focus when `when` allows it, and hides on leave, blur and Escape. */
export class TooltipMachine extends KitMachine<{ open: boolean }> {
  constructor(private readonly when: () => (() => boolean) | undefined) {
    super({ open: false });
  }

  readonly show = (): void => {
    const when = this.when();
    this.set({ open: when ? when() : true });
  };

  readonly hide = (): void => this.set({ open: false });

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

// The state machine of the toast region: the toasts on screen with the ones that still leave, the
// hold of the timers under the pointer or the focus, and the presses that stay in the region.
import type { Toast, ToastStore } from '../toasts.mts';
import { KitMachine } from './machine.mts';

/** The time a toast takes to enter and to leave, in milliseconds. The kit CSS has the same number. */
export const TOAST_MOTION_MS = 150;

/** The attribute of a toast element that holds the id of its toast. */
export const TOAST_ID_ATTRIBUTE = 'data-toast-id';

export interface ToastItem {
  toast: Toast;
  /** The store dropped the toast, and its element fades out. */
  leaving: boolean;
}

/** False under reduced motion, and in a document with no `matchMedia`, such as a server or a test. */
function motionAllowed(): boolean {
  return typeof globalThis.matchMedia === 'function' && !globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class ToasterMachine extends KitMachine<{ items: readonly ToastItem[] }> {
  private readonly exits = new Map<string, ReturnType<typeof setTimeout>>();
  private region: HTMLElement | null = null;
  private returnTo: HTMLElement | null = null;
  private hovered = false;
  private focused = false;
  private release: (() => void) | null = null;

  constructor(private readonly store: () => ToastStore) {
    super({ items: store().list().map((toast) => ({ toast, leaving: false })) });
  }

  /** Follows the store and the pointer and focus of `region`, for the life of the mount. */
  watch(region: HTMLElement): () => void {
    this.region = region;
    const unsubscribe = this.store().subscribe(this.sync);
    this.sync();
    const listeners = this.regionListeners(region);
    for (const [type, listener] of listeners) region.addEventListener(type, listener);
    return () => {
      for (const [type, listener] of listeners) region.removeEventListener(type, listener);
      unsubscribe();
      for (const timer of this.exits.values()) clearTimeout(timer);
      this.exits.clear();
      this.hold(false, false);
      this.region = null;
    };
  }

  readonly dismiss = (id: string): void => this.store().dismiss(id);

  /** The press of the action button. A toast that already leaves takes no second press. */
  act(id: string): void {
    const toast = this.store().list().find((t) => t.id === id);
    if (toast?.action == null) return;
    if (!toast.persistent) this.store().dismiss(id);
    toast.action.onClick();
  }

  private regionListeners(region: HTMLElement): Array<[string, (event: Event) => void]> {
    const outside = (event: Event): Element | null => {
      const other = (event as FocusEvent).relatedTarget;
      return other instanceof Element && !region.contains(other) ? other : null;
    };
    return [
      ['pointerenter', () => this.hold(true, this.focused)],
      ['pointerleave', () => this.hold(false, this.focused)],
      [
        'focusin',
        (event) => {
          const from = outside(event);
          if (from instanceof HTMLElement) this.returnTo = from;
          this.hold(this.hovered, true);
        },
      ],
      ['focusout', (event) => (outside(event) !== null || (event as FocusEvent).relatedTarget === null) && this.hold(this.hovered, false)],
      // An open popover closes on a press that reaches the document. A press on a toast is not one.
      ['pointerdown', (event) => event.stopPropagation()],
      // A mouse press on a button leaves the focus where it is, such as in the open dialog.
      ['mousedown', (event) => event.target instanceof Element && event.target.closest('button') !== null && event.preventDefault()],
    ];
  }

  /** Holds the timers of the store while the pointer or the focus is in the region. */
  private hold(hovered: boolean, focused: boolean): void {
    this.hovered = hovered;
    this.focused = focused;
    if (hovered || focused) {
      this.release ??= this.store().hold();
      return;
    }
    this.release?.();
    this.release = null;
  }

  /** Takes the list of the store. A toast that left it fades out in its old place, unless a new one took its key. */
  private readonly sync = (): void => {
    const live = this.store().list();
    const ids = new Set(live.map((toast) => toast.id));
    const keys = new Set(live.flatMap((toast) => (toast.key === null ? [] : [toast.key])));
    const items: ToastItem[] = live.map((toast) => ({ toast, leaving: false }));
    this.state().items.forEach(({ toast, leaving }, index) => {
      if (ids.has(toast.id)) return;
      if (!leaving) {
        this.passFocus(toast.id);
        if (!motionAllowed() || (toast.key !== null && keys.has(toast.key))) return;
        this.exits.set(toast.id, setTimeout(() => this.drop(toast.id), TOAST_MOTION_MS));
      }
      items.splice(Math.min(index, items.length), 0, { toast, leaving: true });
    });
    this.set({ items });
    // The browser sends no leave event for a region that shrinks to nothing.
    if (live.length === 0) this.hold(false, false);
  };

  private drop(id: string): void {
    this.exits.delete(id);
    this.set({ items: this.state().items.filter((item) => item.toast.id !== id) });
  }

  /** Moves the focus out of a toast that goes: to a button of another toast, else to where it came from. */
  private passFocus(id: string): void {
    const active = this.region?.ownerDocument.activeElement;
    if (!(active instanceof HTMLElement) || !this.region?.contains(active)) return;
    if (active.closest(`[${TOAST_ID_ATTRIBUTE}]`)?.getAttribute(TOAST_ID_ATTRIBUTE) !== id) return;
    const live = new Set(this.store().list().map((toast) => toast.id));
    const next = Array.from(this.region.querySelectorAll<HTMLElement>(`[${TOAST_ID_ATTRIBUTE}] button`)).find((button) =>
      live.has(button.closest(`[${TOAST_ID_ATTRIBUTE}]`)?.getAttribute(TOAST_ID_ATTRIBUTE) ?? ''),
    );
    if (next !== undefined) next.focus();
    else if (this.returnTo?.isConnected) this.returnTo.focus();
    else active.blur();
  }
}

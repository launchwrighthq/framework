// Focus helpers of the modal dialog (WAI-ARIA Authoring Practices). They need the DOM, so only
// the kits import them, and the root export of the module stays free of DOM types.

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** The elements in `root` that Tab reaches, in document order. */
export function tabbables(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest('[hidden],[inert]'));
}

const FIELD = 'input:not([type="button"], [type="submit"], [type="reset"], [type="image"]), select, textarea, [role="combobox"]:not([aria-disabled="true"])';

/** Marks a control that takes the first focus of a panel only when no other control can. */
export const LATE_FOCUS = { 'data-autofocus': 'false' } as const;

/**
 * The control that takes the focus when `root` opens: the first field, else the first control, in
 * its `data-autofocus="true"` element, else in `root`. A control with `LATE_FOCUS` comes last, such
 * as an info button, which opens its tooltip on focus.
 */
export function startControl(root: Element): HTMLElement | undefined {
  const startOf = (area: Element): HTMLElement | undefined => {
    const early = tabbables(area).filter((el) => el.dataset['autofocus'] !== 'false');
    return early.find((el) => el.matches(FIELD)) ?? early[0];
  };
  const marked = root.querySelector('[data-autofocus="true"]');
  return (marked === null ? undefined : startOf(marked)) ?? startOf(root) ?? tabbables(root)[0];
}

/** Moves the focus into a modal panel that opens: to its start control, else to the panel. */
export function focusFirst(panel: HTMLElement): void {
  (startControl(panel) ?? panel).focus({ preventScroll: true });
}

/**
 * Calls `handle` for each key press while no element has the focus, such as after the focused
 * button turned disabled. The panel of an overlay does not get that key. Returns the stop call.
 */
export function onLostKey(doc: Document, handle: (event: KeyboardEvent) => void): () => void {
  const listener = (event: KeyboardEvent): void => {
    if (event.target === doc.body && !event.defaultPrevented) handle(event);
  };
  doc.addEventListener('keydown', listener);
  return () => doc.removeEventListener('keydown', listener);
}

/**
 * True when the focus sits in another open modal panel than `own`. A closing overlay then leaves
 * the focus there: handing it back to the page would take it from the panel that is on screen.
 */
export function focusInOtherModal(doc: Document, own: Element | null): boolean {
  const active = doc.activeElement;
  if (!(active instanceof Element)) return false;
  const modal = active.closest('[aria-modal="true"]');
  return modal !== null && modal !== own && !(own?.contains(modal) ?? false);
}

/**
 * Keeps Tab and Shift+Tab inside `root`: from the last element Tab goes to the first, and the
 * reverse. Returns true when it moved the focus (the caller then cancels the default action).
 */
export function trapTab(event: { key: string; shiftKey: boolean }, root: HTMLElement): boolean {
  if (event.key !== 'Tab') return false;
  const list = tabbables(root);
  const first = list[0];
  const last = list.at(-1);
  const active = root.ownerDocument.activeElement;
  if (first === undefined || last === undefined) {
    root.focus();
    return true;
  }
  if (event.shiftKey && (active === first || active === root)) {
    last.focus();
    return true;
  }
  if (!event.shiftKey && active === last) {
    first.focus();
    return true;
  }
  return false;
}

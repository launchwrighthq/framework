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

/**
 * The control that takes the focus when `root` opens: the first one in its `data-autofocus="true"`
 * element, else the first one in `root`. An info button (`data-autofocus="false"`) comes last.
 */
export function startControl(root: Element): HTMLElement | undefined {
  const area = root.querySelector('[data-autofocus="true"]') ?? root;
  return tabbables(area).find((el) => el.dataset['autofocus'] !== 'false') ?? tabbables(root)[0];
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

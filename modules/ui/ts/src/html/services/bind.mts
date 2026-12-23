// `bind` finds the `data-lw` elements of a page and gives each one its kit machine.
import { bindConfirm } from './confirm.mts';
import { bindDateRange } from './date-range.mts';
import { bindDialog, bindOpener, bindSheet } from './dialog.mts';
import { type BindContext, type Binder, DEFAULT_HTML_TEXT, type HtmlText, KitMarkupError } from './markup.mts';
import { bindMenu } from './menu.mts';
import { bindCollapsible, bindPopover } from './popover.mts';
import { bindTabs } from './tabs.mts';
import { holdToaster } from './toaster.mts';
import { bindTooltip } from './tooltip.mts';

export interface BindOptions {
  /** Words in place of the English defaults, such as `cancel` or `apply`. */
  text?: Partial<HtmlText> | undefined;
  /** The clock in milliseconds, which gives today. Default: `Date.now`. */
  now?: (() => number) | undefined;
}

/** The values of `data-lw`. */
const KINDS: Readonly<Record<string, Binder>> = {
  dialog: bindDialog,
  sheet: bindSheet,
  menu: bindMenu,
  tabs: bindTabs,
  tooltip: bindTooltip,
  popover: bindPopover,
  collapsible: bindCollapsible,
  'date-range': bindDateRange,
};

const SELECTOR = '[data-lw], [data-lw-open], [data-lw-confirm]';

/** The binders of one element. An element can open a dialog and have a kind of its own. */
function bindersOf(element: HTMLElement): Binder[] {
  const binders: Binder[] = [];
  const kind = element.getAttribute('data-lw');
  if (kind !== null) {
    const binder = Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
    if (binder === undefined) throw new KitMarkupError(element, `data-lw is not one of ${Object.keys(KINDS).join(', ')}`);
    binders.push(binder);
  }
  if (element.hasAttribute('data-lw-open')) binders.push(bindOpener);
  if (element.hasAttribute('data-lw-confirm')) binders.push(bindConfirm);
  return binders;
}

/** Runs every call in reverse order, and each one once. */
function releaseAll(releases: Array<() => void>): void {
  for (let release = releases.pop(); release !== undefined; release = releases.pop()) release();
}

const held = new WeakMap<Element, { users: number; stops: Array<() => void> }>();

/** Wires `element` for the first caller and takes the wiring off after the last release. */
function hold(element: HTMLElement, context: BindContext): () => void {
  let own = held.get(element);
  if (own === undefined) {
    own = { users: 0, stops: [] };
    try {
      for (const binder of bindersOf(element)) own.stops.push(binder(element, context));
    } catch (error) {
      releaseAll(own.stops);
      throw error;
    }
    held.set(element, own);
  }
  const entry = own;
  entry.users += 1;
  return () => {
    entry.users -= 1;
    if (entry.users > 0) return;
    held.delete(element);
    releaseAll(entry.stops);
  };
}

/**
 * Wires `root` and every element below it that carries a `data-lw` attribute, and puts `toast` on
 * `window.lw`. Default root: the page. Call it again after new markup comes in: an element that is
 * bound keeps its one set of handlers. The returned call takes the handlers of this call off. An
 * element that two calls bound stays wired until both are off.
 */
export function bind(root: Element = document.documentElement, options: BindOptions = {}): () => void {
  const context: BindContext = { text: { ...DEFAULT_HTML_TEXT, ...options.text }, now: options.now ?? Date.now };
  const releases: Array<() => void> = [holdToaster(context.text)];
  const elements = [root, ...root.querySelectorAll(SELECTOR)].filter((element) => element instanceof HTMLElement && element.matches(SELECTOR));
  try {
    for (const element of elements) releases.push(hold(element as HTMLElement, context));
  } catch (error) {
    releaseAll(releases);
    throw error;
  }
  return () => releaseAll(releases);
}

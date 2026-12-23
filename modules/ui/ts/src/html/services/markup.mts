// What each binder of the HTML binding shares: the classes, the ids, the words and the reads of the markup.
import { type ComponentName, kitClass, type PartOf } from '../../services/classes.mts';
import { DEFAULT_KIT_TEXT, type KitText } from '../../services/text.mts';

/** The words that the binding draws: the kit words, and the names of the toast parts. */
export interface HtmlText extends KitText {
  /** The name of the toast region. */
  notifications: string;
  /** The name of the close button of a toast. */
  dismiss: string;
  /** The name of the spinner of a busy toast. */
  loading: string;
}

export const DEFAULT_HTML_TEXT: Readonly<HtmlText> = Object.freeze({ ...DEFAULT_KIT_TEXT, notifications: 'Notifications', dismiss: 'Dismiss', loading: 'Loading' });

export interface BindContext {
  text: HtmlText;
  /** The clock in milliseconds. It gives today. */
  now: () => number;
}

/** Wires one element and returns the call that takes the wiring off. */
export type Binder = (element: HTMLElement, context: BindContext) => () => void;

/** The page markup breaks a rule of the binding. The message names the element and the fix. */
export class KitMarkupError extends Error {
  constructor(
    readonly element: Element,
    message: string,
  ) {
    super(`${(element.cloneNode(false) as Element).outerHTML}: ${message}`);
    this.name = 'KitMarkupError';
  }
}

/** The class function of one component. */
export const classesOf =
  <C extends ComponentName>(component: C) =>
  (part: PartOf<C>, ...modifiers: Array<string | false | null | undefined>): string =>
    kitClass(undefined, component, part, ...modifiers);

let count = 0;

/** An id that no other element of the page has. */
export function uniqueId(): string {
  count += 1;
  return `lw-html-${count}`;
}

/** The id of `element`. An element without one gets `fallback`. */
export function idOf(element: Element, fallback: string): string {
  element.id ||= fallback;
  return element.id;
}

/** The first element of `selector` in `root`, or a `KitMarkupError` that names the selector. */
export function part(root: Element, selector: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(`:scope > ${selector}`);
  if (found === null) throw new KitMarkupError(root, `the element needs a child ${selector}`);
  return found;
}

/** The value of the `data-lw-<name>` attribute when it is one of `allowed`. Undefined without the attribute. */
export function choice<T extends string>(element: Element, name: string, allowed: readonly T[]): T | undefined {
  const value = element.getAttribute(`data-lw-${name}`);
  if (value === null) return undefined;
  const found = allowed.find((entry) => entry === value);
  if (found === undefined) throw new KitMarkupError(element, `data-lw-${name} is not one of ${allowed.join(', ')}`);
  return found;
}

export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export const ALIGNS = ['start', 'center', 'end'] as const;

/** True when a click on `target` asks the overlay of `panel` to close, and not an overlay inside it. */
export function asksClose(target: EventTarget | null, panel: Element): boolean {
  const control = target instanceof Element ? target.closest('[data-lw-close]') : null;
  return control !== null && control.closest('[role="dialog"], [role="alertdialog"]') === panel;
}

// A small view layer for the parts that the binding draws, such as a calendar. `patch` changes the
// elements in place, so the focus, the caret and a running animation survive a new draw.

export type Attribute = string | number | boolean | null | undefined;
export type Attributes = Readonly<Record<string, Attribute>>;
export type Handlers = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };

export interface ViewNode {
  tag: string;
  /** `key` keeps an element with its node in a list, and `value` writes the live value of a field. */
  attributes: Attributes;
  children: readonly ViewChild[];
  on: Handlers;
}

/** Null draws nothing. */
export type ViewChild = ViewNode | string | null;

const SVG = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'circle', 'rect']);

const keys = new WeakMap<Node, Attribute>();
const handlers = new WeakMap<Element, Record<string, ((event: Event) => void) | undefined>>();

export function h(tag: string, attributes: Attributes = {}, children: readonly ViewChild[] = [], on: Handlers = {}): ViewNode {
  return { tag, attributes, children, on };
}

/** The text of an attribute, or null for no attribute. An `aria-` state writes its `false`. */
function attributeText(name: string, value: Attribute): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'boolean' || name.startsWith('aria-')) return String(value);
  return value ? '' : null;
}

export function setAttributes(element: Element, attributes: Attributes): void {
  for (const [name, value] of Object.entries(attributes)) {
    const text = attributeText(name, value);
    if (text === null) element.removeAttribute(name);
    else if (element.getAttribute(name) !== text) element.setAttribute(name, text);
  }
}

function setHandlers(element: Element, on: Handlers): void {
  const known = handlers.get(element) ?? {};
  const next = on as Record<string, ((event: Event) => void) | undefined>;
  for (const type of Object.keys(next)) {
    if (!(type in known)) element.addEventListener(type, (event) => handlers.get(element)?.[type]?.(event));
  }
  // An old type keeps its key, so a later draw adds no second listener.
  const off = Object.fromEntries(Object.keys(known).map((type) => [type, undefined]));
  handlers.set(element, { ...off, ...next });
}

function update(element: Element, node: ViewNode): void {
  const { key, value, ...attributes } = node.attributes;
  const gone = element.getAttributeNames().filter((name) => !(name in attributes) && name !== 'value');
  for (const name of gone) element.removeAttribute(name);
  setAttributes(element, attributes);
  setHandlers(element, node.on);
  patch(element, node.children);
  keys.set(element, key);
  // After the children, because a select takes only the value of an option that it has.
  if (value !== undefined && 'value' in element && element.value !== value) element.value = value;
}

function reusable(old: ChildNode | undefined, child: ViewNode | string): old is ChildNode {
  if (old === undefined) return false;
  if (typeof child === 'string') return old instanceof Text;
  return old instanceof Element && old.localName === child.tag && keys.get(old) === child.attributes['key'];
}

function create(child: ViewNode | string): ChildNode {
  if (typeof child === 'string') return document.createTextNode(child);
  return SVG_TAGS.has(child.tag) ? document.createElementNS(SVG, child.tag) : document.createElement(child.tag);
}

/** Makes `children` the content of `host`. It keeps each element that has the same tag and key at its place. */
export function patch(host: Element, children: readonly ViewChild[]): void {
  const next = children.filter((child) => child !== null);
  const wanted = new Set(next.map((child) => (typeof child === 'string' ? undefined : child.attributes['key'])));
  // A keyed element that goes leaves first, so the ones after it keep their place in the document.
  for (const old of [...host.childNodes]) {
    const key = keys.get(old);
    if (key !== undefined && !wanted.has(key)) old.remove();
  }
  next.forEach((child, index) => {
    const old = host.childNodes[index];
    const node = reusable(old, child) ? old : create(child);
    if (node !== old) host.insertBefore(node, old ?? null);
    if (typeof child !== 'string') update(node as Element, child);
    else if (node.nodeValue !== child) node.nodeValue = child;
  });
  while (host.childNodes.length > next.length) host.lastChild?.remove();
}

/** A new element of `node`. */
export function render(node: ViewNode): HTMLElement {
  const element = create(node) as unknown as HTMLElement;
  update(element, node);
  return element;
}

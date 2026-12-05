// Mounts React trees of the Lab app in jsdom with `act`, and finds and drives their elements.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const mounted: Array<{ root: Root; host: HTMLElement }> = [];

/** Renders `node` and lets its loads land. */
export async function mount(node: ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await settle();
  return host;
}

/** Unmounts every tree of the test. Call it in afterEach. */
export function unmountAll(): void {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
}

/** Lets answered promises and the renders they cause land. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => Promise.resolve());
}

export async function click(el: Element): Promise<void> {
  await act(async () => (el as HTMLElement).click());
  await settle();
}

/** Types into a controlled input or textarea the way React reads it. */
export async function typeInto(el: Element, value: string): Promise<void> {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export async function pressKey(key: string, target: EventTarget = window): Promise<void> {
  await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  await settle();
}

/** The button whose text is `name`. */
export function button(host: ParentNode, name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`no button "${name}" in: ${[...host.querySelectorAll('button')].map((b) => b.textContent).join(' | ')}`);
  return found;
}

/** The field whose label text is `label`. */
export function field(host: ParentNode, label: string): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  const lab = [...host.querySelectorAll('label')].find((l) => l.textContent?.trim() === label);
  const el = lab?.htmlFor ? host.querySelector(`[id="${lab.htmlFor}"]`) : lab?.querySelector('input,textarea,select');
  if (!el) throw new Error(`no field "${label}"`);
  return el as HTMLInputElement;
}

export function text(host: Element): string {
  return host.textContent?.replace(/\s+/g, ' ') ?? '';
}

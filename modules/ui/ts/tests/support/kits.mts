// Mounts a named case of the Solid or the React test kit in jsdom, and presses keys on the focus.
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { render as solidRender } from 'solid-js/web';
import { cases as reactCases } from './react/kit.tsx';
import { cases as solidCases } from './solid/kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export type Mount = (name: string, container: HTMLElement) => Promise<() => void>;

export const kits: Array<[string, Mount]> = [
  [
    'solid',
    async (name, container) => {
      const build = solidCases[name];
      if (build === undefined) throw new Error(`no solid case ${name}`);
      return solidRender(build, container);
    },
  ],
  [
    'react',
    async (name, container) => {
      const build = reactCases[name];
      if (build === undefined) throw new Error(`no react case ${name}`);
      const root = createRoot(container);
      await act(async () => root.render(createElement(Fragment, null, build())));
      return () => act(() => root.unmount());
    },
  ],
];

/** Fires a keydown on the focused element, as a key press does. */
export async function press(key: string, init: KeyboardEventInit = {}): Promise<void> {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
}

/** Sets the value of a field as typing does, then fires `input`, which React and Solid both read. */
export async function type(field: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

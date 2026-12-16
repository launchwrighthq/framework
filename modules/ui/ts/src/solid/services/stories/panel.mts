// The local state of a story wrapper: it starts from the panel value and follows each panel edit,
// so a controlled kit component works in the Kit section.
import { type Accessor, createEffect, createSignal, on } from 'solid-js';

export function panelSignal<T>(read: () => T): [Accessor<T>, (next: T) => void] {
  const [value, setValue] = createSignal<T>(read());
  const set = (next: T): void => void setValue(() => next);
  createEffect(on(read, set, { defer: true }));
  return [value, set];
}

/** The props of a story wrapper around a component with `value` and `onChange`. */
export type Controlled<V, P> = P & { value: V; onChange: (value: V) => void };

/** The local value of a controlled component. A change sets it and calls the `onChange` action. */
export function controlled<V>(read: () => V, onChange: (value: V) => void): [Accessor<V>, (next: V) => void] {
  const [value, setValue] = panelSignal(read);
  return [
    value,
    (next) => {
      setValue(next);
      onChange(next);
    },
  ];
}

/** `controlled` on the `value` and the `onChange` of the story props. */
export function controlledValue<V>(props: { value: V; onChange: (value: V) => void }): [Accessor<V>, (next: V) => void] {
  return controlled(
    () => props.value,
    (next) => props.onChange(next),
  );
}

/** The open state of an overlay story. A close sets it to false and calls the `onClose` action. */
export function overlay(props: { open: boolean; onClose: () => void }): { open: Accessor<boolean>; show: () => void; close: () => void } {
  const [open, setOpen] = panelSignal(() => props.open);
  return {
    open,
    show: () => setOpen(true),
    close: () => {
      setOpen(false);
      props.onClose();
    },
  };
}

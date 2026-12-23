// The local state of a story wrapper: it starts from the panel value and follows each panel edit,
// so a controlled kit component works in the Kit section.
import { useEffect, useState } from 'react';

export function usePanelState<T>(value: T): [T, (next: T) => void] {
  const [state, setState] = useState<T>(value);
  useEffect(() => setState(() => value), [value]);
  return [state, (next) => setState(() => next)];
}

/** The props of a story wrapper around a component with `value` and `onChange`. */
export type Controlled<V, P = unknown> = P & { value: V; onChange: (value: V) => void };

/** The local value of a controlled component. A change sets it and calls the `onChange` action. */
export function useControlled<V>(props: { value: V; onChange: (value: V) => void }): [V, (next: V) => void] {
  const [value, setValue] = usePanelState(props.value);
  return [
    value,
    (next) => {
      setValue(next);
      props.onChange(next);
    },
  ];
}

/** The open state of an overlay story. A close sets it to false and calls the `onClose` action. */
export function useOverlay(props: { open: boolean; onClose: () => void }): { open: boolean; show: () => void; close: () => void } {
  const [open, setOpen] = usePanelState(props.open);
  return {
    open,
    show: () => setOpen(true),
    close: () => {
      setOpen(false);
      props.onClose();
    },
  };
}

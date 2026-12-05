// The React binding of the kit state machines (`services/machines`).
import { useRef, useState, useSyncExternalStore } from 'react';
import type { KitMachine } from '../../services/machines/machine.mts';

/** One machine per mount that reads the latest props, and a render on each change of its state. */
export function useKitMachine<P, M extends KitMachine<object>>(props: P, make: (props: () => P) => M): M {
  const latest = useRef(props);
  latest.current = props;
  const [machine] = useState(() => make(() => latest.current));
  useSyncExternalStore(machine.subscribe, machine.state, machine.state);
  return machine;
}

// The Solid binding of the kit state machines (`services/machines`).
import { type Accessor, createSignal, onCleanup } from 'solid-js';
import type { KitMachine } from '../../services/machines/machine.mts';

/**
 * The state of `machine` as a signal. A view reads it before a derived value of the machine, such
 * as `shown()`, so the tracking scope runs again on each change.
 */
export function bindKitMachine<S extends object>(machine: KitMachine<S>): Accessor<S> {
  const [state, setState] = createSignal(machine.state(), { equals: false });
  onCleanup(machine.subscribe(() => setState(() => machine.state())));
  return state;
}

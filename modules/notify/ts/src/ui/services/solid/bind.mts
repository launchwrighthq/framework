// Binds a screen state to Solid: a signal of its view that follows each change until cleanup.
import { type Accessor, createSignal, onCleanup } from 'solid-js';
import type { ScreenState } from '../screen-state.mts';

/** The view of `screen` as a signal. Call it inside a component. */
export function screenView<S extends object>(screen: ScreenState<S>): Accessor<S> {
  const [view, setView] = createSignal<S>(screen.state);
  onCleanup(screen.subscribe(() => setView(() => screen.state)));
  return view;
}

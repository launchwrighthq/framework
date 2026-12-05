// Binds a screen state to React: one state per mounted view and per `deps`, and a render after
// each change.
import { type DependencyList, useMemo, useSyncExternalStore } from 'react';
import type { ScreenState } from '../screen-state.mts';

type ViewOf<T> = T extends ScreenState<infer S> ? S : never;

/** The screen state that `make` builds, built again when `deps` change, and its view now. */
export function useScreen<T extends ScreenState<object>>(make: () => T, deps: DependencyList): [T, ViewOf<T>] {
  const screen = useMemo(make, deps);
  const view = useSyncExternalStore(screen.subscribe, () => screen.state) as ViewOf<T>;
  return [screen, view];
}

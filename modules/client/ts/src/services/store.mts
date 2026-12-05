// A small observable value with no UI library in it. The Solid and React adapters turn a store
// into a signal or a hook, and a React Native app reads the same store.

/** A value that changes over time. `subscribe` returns the unsubscribe. */
export interface Store<T> {
  get(): T;
  subscribe(listener: (value: T) => void): () => void;
}

/** A store that its owner can set. */
export interface WritableStore<T> extends Store<T> {
  set(value: T): void;
}

/** Makes a store. `set` calls each listener with the new value, in subscribe order. */
export function createStore<T>(initial: T): WritableStore<T> {
  let value = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      for (const listener of [...listeners]) listener(next);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

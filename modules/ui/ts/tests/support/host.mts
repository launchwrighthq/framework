// A host of the page for the kit tests: it records the haptics and holds the back handlers.
import type { KitInsets, KitPlatform } from '../../src/index.mts';

export interface FakeHost {
  platform: KitPlatform;
  haptics: string[];
  /** Presses the back button of the host. */
  back: () => void;
  /** The count of registered back handlers. */
  waiting: () => number;
  setInsets: (next: Partial<KitInsets>) => void;
}

export function fakeHost(): FakeHost {
  const haptics: string[] = [];
  const handlers: Array<() => void> = [];
  const listeners = new Set<() => void>();
  let insets: KitInsets = { top: 46, right: 0, bottom: 20, left: 0 };
  return {
    haptics,
    back: () => handlers.at(-1)?.(),
    waiting: () => handlers.length,
    setInsets: (next) => {
      insets = { ...insets, ...next };
      for (const listener of listeners) listener();
    },
    platform: {
      haptic: (kind) => void haptics.push(kind),
      insets: () => insets,
      onBack: (handler) => {
        handlers.push(handler);
        return () => void handlers.splice(handlers.lastIndexOf(handler), 1);
      },
      onInsets: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  };
}

/** The host of the platform cases. A test replaces it before it mounts a case. */
export const host: { current: FakeHost } = { current: fakeHost() };

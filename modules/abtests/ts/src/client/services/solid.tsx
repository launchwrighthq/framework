/** @jsxImportSource solid-js */
// @launchwrighthq/abtests/client/solid: `useABTest` and `<ABTest>` for Solid.
// Compile with vite-plugin-solid.
import { createContext, createEffect, createSignal, type JSX, on, onCleanup, untrack, useContext } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { AbtestsClient } from './store.mts';

const AbtestsContext = createContext<AbtestsClient>();

export interface AbtestsProviderProps {
  client: AbtestsClient;
  /** The signed-in user id, or null for a visitor. A change calls `client.refresh()`, which needs `load`. */
  subject?: string | null;
  children: JSX.Element;
}

/** Gives the client store to `useABTest` and `<ABTest>` below it. */
export function AbtestsProvider(props: AbtestsProviderProps): JSX.Element {
  createEffect(on(() => props.subject, () => void untrack(() => props.client).refresh(), { defer: true }));
  return <AbtestsContext.Provider value={props.client}>{props.children}</AbtestsContext.Provider>;
}

function useClient(): AbtestsClient {
  const client = useContext(AbtestsContext);
  if (client === undefined) throw new Error('useABTest needs an <AbtestsProvider> above it');
  return client;
}

/**
 * The test `name`: `group()` (the group now), `shown()` (the group to paint, null while unknown),
 * `expose()` (posts one exposure and gives its id) and `act(action)`.
 */
export function useABTest(name: string) {
  const client = useClient();
  const [tick, setTick] = createSignal(client.version());
  onCleanup(client.subscribe(() => setTick(client.version())));
  return {
    group: (): string => (tick(), client.group(name)),
    shown: (): string | null => (tick(), client.shown(name)),
    expose: (opts?: { subjectRef?: string }): string => client.expose(name, opts),
    act: (action: string): void => client.act(name, action),
  };
}

export interface ABTestProps {
  name: string;
  /** Each rising edge is one exposure. Absent: one exposure when the component mounts. */
  active?: boolean;
  /** One render function per group. The group to paint draws. */
  variants: Record<string, () => JSX.Element>;
}

/**
 * Paints `shown(name)`: the remembered group, or nothing, until the launch answer. Exposes the
 * group with its proof from the launch answer. While its exposure is current, a launch refresh
 * does not swap the screen.
 */
export function ABTest(props: ABTestProps): JSX.Element {
  const client = useClient();
  const name = untrack(() => props.name);
  const test = useABTest(name);
  let mine: string | undefined;
  const release = (): void => {
    if (mine !== undefined) client.release(name, mine);
    mine = undefined;
  };
  createEffect(
    on(
      () => props.active,
      (active, previous) => {
        if (active === undefined) {
          if (mine === undefined) mine = client.expose(name, { hold: true });
        } else if (active && !previous) mine = client.expose(name, { hold: true });
        else if (!active && previous) release();
      },
    ),
  );
  onCleanup(release);
  return <Dynamic component={props.variants[test.shown() ?? ''] ?? (() => null)} />;
}

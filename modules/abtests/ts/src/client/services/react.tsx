/** @jsxImportSource react */
// @launchwrighthq/abtests/client/react: `useABTest` and `<ABTest>` for React 19,
// on `useSyncExternalStore`.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import type { AbtestsClient } from './store.mts';

const AbtestsContext = createContext<AbtestsClient | null>(null);

export interface AbtestsProviderProps {
  client: AbtestsClient;
  /** The signed-in user id, or null for a visitor. A change calls `client.refresh()`, which needs `load`. */
  subject?: string | null;
  children: ReactNode;
}

/** Gives the client store to `useABTest` and `<ABTest>` below it. */
export function AbtestsProvider({ client, subject, children }: AbtestsProviderProps): ReactNode {
  const seen = useRef(subject);
  useEffect(() => {
    if (seen.current === subject) return;
    seen.current = subject;
    void client.refresh();
  }, [client, subject]);
  return <AbtestsContext.Provider value={client}>{children}</AbtestsContext.Provider>;
}

function useClient(): AbtestsClient {
  const client = useContext(AbtestsContext);
  if (client === null) throw new Error('useABTest needs an <AbtestsProvider> above it');
  return client;
}

/** The test `name`: `group` (the group now), `shown` (the group to paint, null while unknown), `expose()` and `act(action)`. */
export function useABTest(name: string) {
  const client = useClient();
  useSyncExternalStore(client.subscribe, client.version, client.version);
  const expose = useCallback((opts?: { subjectRef?: string }) => client.expose(name, opts), [client, name]);
  const act = useCallback((action: string) => client.act(name, action), [client, name]);
  return { group: client.group(name), shown: client.shown(name), expose, act };
}

export interface ABTestProps {
  name: string;
  /** Each rising edge is one exposure. Absent: one exposure when the component mounts. */
  active?: boolean;
  /** One render function per group. The group to paint draws. */
  variants: Record<string, () => ReactNode>;
}

/**
 * Paints `shown(name)`: the remembered group, or nothing, until the launch answer. Exposes the
 * group with its proof from the launch answer. While its exposure is current, a launch refresh
 * does not swap the screen.
 */
export function ABTest({ name, active, variants }: ABTestProps): ReactNode {
  const client = useClient();
  const test = useABTest(name);
  const mine = useRef<string | undefined>(undefined);
  const previous = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    const was = previous.current;
    previous.current = active;
    if (active === undefined) {
      if (mine.current === undefined) mine.current = client.expose(name, { hold: true });
    } else if (active && !was) mine.current = client.expose(name, { hold: true });
    else if (!active && was && mine.current !== undefined) {
      client.release(name, mine.current);
      mine.current = undefined;
    }
  }, [active, client, name]);
  useEffect(
    () => () => {
      if (mine.current !== undefined) client.release(name, mine.current);
      mine.current = undefined;
    },
    [client, name],
  );
  const draw = test.shown === null ? undefined : variants[test.shown];
  return draw === undefined ? null : draw();
}

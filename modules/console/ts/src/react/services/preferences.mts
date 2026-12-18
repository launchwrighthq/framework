// A saved preference of the signed-in operator, on the server (`console_preferences`), so a column
// layout or a dashboard layout follows the operator to another browser.
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Preference } from '../../services/wire.mts';
import { ConsoleContext } from './context.tsx';
import { errorText } from './client.mts';

export interface PreferenceState<T> {
  /** The saved value, or null when there is none (or it has the wrong shape). */
  value: T | null;
  /** True after the first read. */
  ready: boolean;
  /**
   * Shows the value at once and saves it. A failed save shows an error toast and keeps the value on screen.
   * A save before the first read returns wins over the value that the read brings.
   */
  save(value: T | null): void;
}

export function usePreference<T>(key: string, accept: (value: unknown) => value is T): PreferenceState<T> {
  const ctx = useContext(ConsoleContext);
  const [value, setValue] = useState<T | null>(null);
  const [ready, setReady] = useState(false);
  const saved = useRef(false);
  const client = ctx?.client;

  useEffect(() => {
    saved.current = false;
    if (client === undefined) {
      setReady(true);
      return undefined;
    }
    let live = true;
    client.get<Preference>(`/preferences/${encodeURIComponent(key)}`).then(
      (pref) => {
        if (!live) return;
        if (!saved.current) setValue(accept(pref.value) ? pref.value : null);
        setReady(true);
      },
      (err: unknown) => {
        if (!live) return;
        setReady(true);
        ctx?.toasts.push({ message: ctx.t('console.write.failed', { message: errorText(err) }), tone: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, [client, key]);

  const save = useCallback(
    (next: T | null) => {
      saved.current = true;
      setValue(next);
      if (client === undefined) return;
      client.put(`/preferences/${encodeURIComponent(key)}`, { value: next }).catch((err: unknown) => {
        ctx?.toasts.push({ message: ctx.t('console.write.failed', { message: errorText(err) }), tone: 'error' });
      });
    },
    [client, key],
  );
  return { value, ready, save };
}

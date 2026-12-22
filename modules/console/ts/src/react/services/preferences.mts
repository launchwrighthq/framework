// A saved preference of the signed-in operator, on the server (`console_preferences`), so a column
// layout or a dashboard layout follows the operator to another browser.
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Preference } from '../../services/wire.mts';
import { errorText } from './client.mts';
import { ConsoleContext } from './context.tsx';

export interface PreferenceState<T> {
  /** The saved value, or null when there is none (or it has the wrong shape). */
  value: T | null;
  /** True after the first read. */
  ready: boolean;
  /** The error of the read, or null. The stored value is then unknown, so a save would replace it unseen. */
  readError: unknown;
  /** The error of the last save, or null after a save that worked. */
  saveError: unknown;
  /**
   * Shows the value at once and saves it. A failed save shows an error toast and keeps the value on screen.
   * A save before the first read returns wins over the value that the read brings.
   */
  save(value: T | null): void;
  /** Reads again after a failed read, else sends the last value again. */
  retry(): void;
}

export interface PreferenceOptions {
  /** Waits this long after the last change before it saves. A change that waits is sent on unmount. Default 0. */
  delayMs?: number;
  /** `state`: a failure shows no toast while the component is mounted. The caller draws `readError` and `saveError`. Default `toast`. */
  failures?: 'toast' | 'state';
  /** Reads and saves nothing: `value` holds what `save` gave it. */
  skip?: boolean;
}

interface PreferenceWriter<T> {
  save(value: T | null): void;
  /** Sends the value that waits, without the delay. */
  flush(): void;
  /** Sends the last value again. */
  retry(): void;
}

/**
 * Sends one value at a time, in order. A newer value replaces one that waits for the delay or for
 * the send before it, so the last value always wins on the server.
 */
function preferenceWriter<T>(send: (value: T | null) => Promise<unknown>, delayMs: number, report: (error: unknown) => void): PreferenceWriter<T> {
  let last: { value: T | null } | null = null;
  let waiting: { value: T | null } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;

  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (sending || waiting === null) return;
    const { value } = waiting;
    waiting = null;
    sending = true;
    const settle = (error: unknown): void => {
      sending = false;
      report(error);
      if (timer === undefined) flush();
    };
    send(value).then(() => settle(null), settle);
  };
  return {
    save(value) {
      last = { value };
      waiting = last;
      clearTimeout(timer);
      if (delayMs > 0) timer = setTimeout(flush, delayMs);
      else flush();
    },
    flush,
    retry() {
      waiting = last;
      flush();
    },
  };
}

const pathOf = (key: string): string => `/preferences/${encodeURIComponent(key)}`;

export function usePreference<T>(key: string, accept: (value: unknown) => value is T, options: PreferenceOptions = {}): PreferenceState<T> {
  const { delayMs = 0, failures = 'toast', skip = false } = options;
  const ctx = useContext(ConsoleContext);
  const [value, setValue] = useState<T | null>(null);
  const [ready, setReady] = useState(false);
  const [readError, setReadError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const saved = useRef(false);
  const mounted = useRef(false);
  const client = skip ? undefined : ctx?.client;

  const tell = (err: unknown): void => {
    if (failures === 'state' && mounted.current) return;
    ctx?.toasts.push({ message: ctx.t('console.write.failed', { message: errorText(err) }), tone: 'error' });
  };
  const failed = useRef(tell);
  useEffect(() => {
    failed.current = tell;
  });

  useEffect(() => {
    saved.current = false;
    if (client === undefined) {
      setReady(true);
      return undefined;
    }
    let live = true;
    client.get<Preference>(pathOf(key)).then(
      (pref) => {
        if (!live) return;
        if (!saved.current) setValue(accept(pref.value) ? pref.value : null);
        setReadError(null);
        setReady(true);
      },
      (err: unknown) => {
        if (!live) return;
        setReadError(err);
        setReady(true);
        failed.current(err);
      },
    );
    return () => {
      live = false;
    };
  }, [client, key, attempt]);

  const writer = useMemo(() => {
    if (client === undefined) return null;
    const report = (err: unknown): void => {
      setSaveError(err);
      if (err !== null) failed.current(err);
    };
    return preferenceWriter<T>((next) => client.put(pathOf(key), { value: next }), delayMs, report);
  }, [client, key, delayMs]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      writer?.flush();
    };
  }, [writer]);

  const save = useCallback(
    (next: T | null) => {
      saved.current = true;
      setValue(next);
      writer?.save(next);
    },
    [writer],
  );
  const retry = useCallback(() => {
    if (readError !== null) setAttempt((n) => n + 1);
    else writer?.retry();
  }, [readError, writer]);
  return { value, ready, readError, saveError, save, retry };
}

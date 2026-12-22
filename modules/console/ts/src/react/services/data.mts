// The data hooks of the console: `usePoll` reads, `useWrite` changes. No query library: a poll
// keeps the last good answer on screen through a failed read, and the header's refresh button
// re-runs every mounted poll through one bus.
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ConsoleApiError } from './client.mts';
import { ConsoleContext } from './context.tsx';

export interface Poll<T> {
  /** The last good answer. It stays through a failed read. */
  data: T | undefined;
  /** The error of the last read, or null after a good one. */
  error: Error | null;
  /** The time of the answer in `data`, in milliseconds since the epoch. Null before the first answer of this mount. */
  readAt?: number | null;
  /** True while a read runs. */
  loading: boolean;
  /** Reads again now. */
  refresh(): void;
  /** Changes `data` on screen at once, for example with the answer of a write, before the next read confirms it. */
  amend(update: (was: T | undefined) => T): void;
}

export interface PollOptions {
  /** A change (by `Object.is`) reads again at once. Put the query of the read here. */
  key?: unknown;
  /** Reads nothing while true. */
  skip?: boolean;
  /**
   * Names the read for the poll cache of this tab. A new mount shows the last answer for the name
   * at once, and two polls with one name at one time share one request. Put the path and the
   * query in it, for example `stats:7d`. The cache keys each name by the tenant of `me`, so an
   * answer never shows in another tenant. The shared request gets no abort signal, because another
   * poll may still wait for it.
   */
  cacheKey?: string;
}

/** The last good answer per tenant and cache key, in this tab only. */
const lastAnswers = new Map<string, unknown>();
/** The request that is out per tenant and cache key, so two polls of one key share it. */
const sharedRequests = new Map<string, Promise<unknown>>();
/** Moves on each clear. The answer of a request that started before a clear stays out of the cache. */
let generation = 0;

/** The slot of a cache key in the tenant of `me`. Outside the console context the tenant is empty. */
function pollSlot(tenant: string | undefined, cacheKey: string | undefined): string | undefined {
  return cacheKey === undefined ? undefined : `${tenant ?? ''}\u0000${cacheKey}`;
}

/** The request of `key` that is out, or a new one. `join` false always asks anew. */
function sharedLoad<T>(key: string, load: () => Promise<T>, join: boolean): Promise<T> {
  const out = sharedRequests.get(key) as Promise<T> | undefined;
  if (join && out !== undefined) return out;
  const next = load();
  sharedRequests.set(key, next);
  const forget = (): void => {
    if (sharedRequests.get(key) === next) sharedRequests.delete(key);
  };
  // Each sharer awaits `next` and handles its refusal. This pair only forgets the settled request.
  next.then(forget, forget);
  return next;
}

/**
 * Forgets every cached answer and shared request, and keeps the answers of the requests that are
 * out from the cache. The console calls it on sign-in, sign-out and tenant switch. Tests call it
 * too: one test file shares the module.
 */
export function clearPollCache(): void {
  generation += 1;
  lastAnswers.clear();
  sharedRequests.clear();
}

/** The time of the last good answer of any poll in this tab, for "Last update" in the header. */
let lastAnswerAt: number | null = null;
const answerListeners = new Set<() => void>();
const answerClock: () => number = Date.now;

function noteAnswer(): void {
  lastAnswerAt = answerClock();
  for (const l of [...answerListeners]) l();
}

function subscribeAnswers(listener: () => void): () => void {
  answerListeners.add(listener);
  return () => answerListeners.delete(listener);
}

const readLastAnswer = (): number | null => lastAnswerAt;

/** The time of the last good answer of any poll in this tab, in milliseconds since the epoch, or null before the first. */
export function useLastAnswer(): number | null {
  return useSyncExternalStore(subscribeAnswers, readLastAnswer, readLastAnswer);
}

let tick = 0;
const bus = new Set<() => void>();

/** Re-runs every mounted `usePoll`. The header's refresh button calls it. */
export function refreshAll(): void {
  tick += 1;
  for (const l of [...bus]) l();
}

function subscribeBus(listener: () => void): () => void {
  bus.add(listener);
  return () => bus.delete(listener);
}

const readTick = (): number => tick;

/** The reads of `refreshAll` that are out, for the turn of the refresh icon. */
let refreshReads = 0;
const refreshListeners = new Set<() => void>();

/** Counts one read of `refreshAll`. The returned call ends it once. */
function beginRefreshRead(): () => void {
  let out = true;
  const move = (by: 1 | -1): void => {
    refreshReads += by;
    for (const l of [...refreshListeners]) l();
  };
  move(1);
  return () => {
    if (!out) return;
    out = false;
    move(-1);
  };
}

function subscribeRefresh(listener: () => void): () => void {
  refreshListeners.add(listener);
  return () => refreshListeners.delete(listener);
}

const readRefreshing = (): boolean => refreshReads > 0;

/** True while a read that `refreshAll` started is out. A beat of an interval does not count. */
export function useRefreshing(): boolean {
  return useSyncExternalStore(subscribeRefresh, readRefreshing, readRefreshing);
}

/**
 * Reads `load` once, then each `intervalMs` (null: once only). A new `key` reads again at once.
 * A beat of the interval is skipped while the read before it is still out, so a read slower than
 * the interval never piles up. An answer is shown only when it is newer than the one on screen:
 * a read that started before an `amend`, a `refresh` or a new `key` is dropped.
 */
export function usePoll<T>(load: (signal: AbortSignal) => Promise<T>, intervalMs: number | null, opts: PollOptions = {}): Poll<T> {
  const cacheKey = pollSlot(useContext(ConsoleContext)?.me.tenant.id, opts.cacheKey);
  const cached = cacheKey !== undefined && lastAnswers.has(cacheKey);
  const [data, setData] = useState<T | undefined>(() => (cached ? (lastAnswers.get(cacheKey) as T) : undefined));
  const [readAt, setReadAt] = useState<number | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(!opts.skip && !cached);
  const [manual, setManual] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  /** The number of the last read that started, and of the read or amend whose data is on screen. */
  const asked = useRef(0);
  const shown = useRef(0);
  const joined = useRef(manual);
  const busTick = useSyncExternalStore(subscribeBus, readTick, readTick);
  const heard = useRef(busTick);
  const skip = opts.skip ?? false;

  useEffect(() => {
    if (skip) {
      setLoading(false);
      return undefined;
    }
    const control = new AbortController();
    let live = true;
    let inFlight = false;
    // The operator's own refresh follows a write, so it never joins a shared request that left before it.
    const fresh = joined.current !== manual;
    joined.current = manual;
    const endRefresh = heard.current === busTick ? undefined : beginRefreshRead();
    heard.current = busTick;
    const run = (join: boolean): void => {
      if (inFlight) return;
      inFlight = true;
      asked.current += 1;
      const seq = asked.current;
      const started = generation;
      setLoading(true);
      const request = cacheKey === undefined ? latest.current(control.signal) : sharedLoad(cacheKey, () => latest.current(new AbortController().signal), join);
      request.then(
        (value) => {
          inFlight = false;
          endRefresh?.();
          if (cacheKey !== undefined && started === generation) lastAnswers.set(cacheKey, value);
          if (!live) return;
          noteAnswer();
          setLoading(false);
          if (seq <= shown.current) return;
          shown.current = seq;
          setData(value);
          setReadAt(answerClock());
          setError(null);
        },
        (err: unknown) => {
          inFlight = false;
          endRefresh?.();
          if (!live || control.signal.aborted) return;
          setError(err instanceof Error ? err : new Error(String(err)));
          setLoading(false);
        },
      );
    };
    run(!fresh);
    const timer = intervalMs === null ? undefined : setInterval(() => run(true), intervalMs);
    return () => {
      live = false;
      endRefresh?.();
      control.abort();
      if (timer !== undefined) clearInterval(timer);
    };
  }, [opts.key, intervalMs, skip, manual, busTick, cacheKey]);

  const refresh = useCallback(() => setManual((n) => n + 1), []);
  const amend = useCallback((update: (was: T | undefined) => T) => {
    shown.current = asked.current;
    setData((was) => update(was));
  }, []);
  return { data, readAt, error, loading, refresh, amend };
}

export interface WriteOptions<T, A extends unknown[] = unknown[]> {
  /**
   * The toast after a good write. Default: the `console.write.done` label. False: no toast. A
   * function gets the result and the call arguments, and gives the sentence or false.
   */
  done?: string | false | ((result: T, ...args: A) => string | false);
  /** Runs after a good write, for example `poll.refresh`. */
  onDone?: (result: T) => void;
  /** A sentence per refusal code, for example `{ 'rbac.role.exists': 'That slug is taken.' }`. */
  refusals?: Record<string, string>;
  /**
   * False: a refusal shows no toast, because an open overlay shows `errorText`. The value at the time
   * of the refusal counts, so `!open` toasts a refusal that comes after the overlay closed. Default true.
   */
  toastErrors?: boolean;
  /**
   * The key of a call, from its arguments, for example the id of a grid row. Calls with different
   * keys run at the same time. Without it, one call runs at a time.
   */
  key?: (...args: A) => string;
}

export interface Write<A extends unknown[], T> {
  /** Runs the write. Resolves with the result, or undefined after a refusal (the hook shows it). */
  run(...args: A): Promise<T | undefined>;
  /** True while a call runs, of any key. */
  busy: boolean;
  /** The error of the call that ended last, or null after a good one. The next `run` clears it. */
  error: Error | null;
  /** The sentence of `error`: the one of `refusals`, else the general failure text. Give it to a `FormSheet` as `error`. */
  errorText: string | null;
  /** The field errors of the call that ended last, by field path. */
  fields: Record<string, string[]>;
  /** The keys whose call runs. Empty without `key`. */
  busyKeys: ReadonlySet<string>;
  /** True while the call of `key` runs. */
  isBusy(key: string): boolean;
}

/** The slot of a call of a write with no `key`. */
const ONE_SLOT = Symbol('console.write');
const NO_KEYS: ReadonlySet<string> = new Set();

/**
 * Wraps a write: marks it busy, toasts the result, maps a refusal code to a sentence, keeps the
 * field errors for the form, and calls `onDone`. Only one call runs at a time. With `key`, one
 * call per key runs at a time: a call whose key runs resolves undefined at once and writes nothing.
 * The state lives in the page.
 */
export function useWrite<A extends unknown[], T>(write: (...args: A) => Promise<T>, opts: WriteOptions<T, A> = {}): Write<A, T> {
  const ctx = useContext(ConsoleContext);
  const toasts = ctx?.toasts;
  const t = ctx?.t ?? ((key: string) => key);
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(NO_KEYS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const running = useRef(new Set<string | typeof ONE_SLOT>());
  const latest = useRef({ write, opts });
  latest.current = { write, opts };
  const sentenceOf = useCallback(
    (e: Error): string => (e instanceof ConsoleApiError ? latest.current.opts.refusals?.[e.code] : undefined) ?? t('console.write.failed', { message: e.message }),
    [t],
  );

  const run = useCallback(
    async (...args: A): Promise<T | undefined> => {
      const slot = latest.current.opts.key?.(...args) ?? ONE_SLOT;
      if (running.current.has(slot)) return undefined;
      const mark = (): void => {
        setBusy(running.current.size > 0);
        if (slot !== ONE_SLOT) setBusyKeys(new Set([...running.current].filter((s) => typeof s === 'string')));
      };
      running.current.add(slot);
      mark();
      setError(null);
      setFields({});
      try {
        const result = await latest.current.write(...args);
        setError(null);
        setFields({});
        const done = latest.current.opts.done;
        const sentence = typeof done === 'function' ? done(result, ...args) : done;
        if (sentence !== false) toasts?.push({ message: sentence ?? t('console.write.done') });
        latest.current.opts.onDone?.(result);
        return result;
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        setError(e);
        setFields(e instanceof ConsoleApiError ? e.fields : {});
        if (latest.current.opts.toastErrors ?? true) toasts?.push({ message: sentenceOf(e), tone: 'error' });
        // eslint-disable-next-line no-restricted-syntax -- the error is in the hook state, and a toast or the page shows it.
        return undefined;
      } finally {
        running.current.delete(slot);
        mark();
      }
    },
    [toasts, t, sentenceOf],
  );
  const isBusy = useCallback((key: string) => busyKeys.has(key), [busyKeys]);
  return { run, busy, error, errorText: error === null ? null : sentenceOf(error), fields, busyKeys, isBusy };
}

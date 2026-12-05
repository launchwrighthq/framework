// The toast queue that the Toaster of both kits shows. It has no UI and no DOM, so a test or a
// non-UI module can push a toast through it.

export type ToastTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
  /** The key of a condition toast. A new toast with the same key replaces it. */
  key: string | null;
  /** A condition: no timer, and only `dismiss` or `clear(key)` removes it. */
  persistent: boolean;
}

export interface ToastInput {
  message: string;
  tone?: ToastTone;
  /** Milliseconds before the toast goes. 0 keeps it until dismissed. Default: 5000, and `errorTimeoutMs` of the store for `error`. */
  timeoutMs?: number;
  /** A toast with the same key replaces the old one, so one condition shows once. */
  key?: string;
  /** Reports a condition, for example "no connection". It has no timer, and the trim to `max` skips it. */
  persistent?: boolean;
}

export interface ToastStore {
  list(): readonly Toast[];
  /** Adds a toast and returns its id. Past `max` toasts, the oldest one that is not persistent goes. */
  push(input: ToastInput): string;
  dismiss(id: string): void;
  /** Removes the toast with this key, for example when the condition ends. */
  clear(key: string): void;
  /** Calls `listener` after each change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** The time of an `error` toast with no `timeoutMs`, in milliseconds. */
export const ERROR_TOAST_MS = 10_000;

export interface ToastStoreOptions {
  max?: number;
  /** Milliseconds before an `error` toast with no `timeoutMs` goes. 0 keeps it until dismissed. Default `ERROR_TOAST_MS`. */
  errorTimeoutMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export function createToastStore(options: ToastStoreOptions = {}): ToastStore {
  const max = options.max ?? 3;
  const errorTimeoutMs = options.errorTimeoutMs ?? ERROR_TOAST_MS;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const listeners = new Set<() => void>();
  const timers = new Map<string, unknown>();
  let toasts: readonly Toast[] = [];
  let next = 0;

  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const stopTimer = (id: string): void => {
    const timer = timers.get(id);
    if (timer !== undefined) clearTimer(timer);
    timers.delete(id);
  };

  const store: ToastStore = {
    list: () => toasts,
    push(input) {
      next += 1;
      const tone = input.tone ?? 'neutral';
      const key = input.key ?? null;
      const persistent = input.persistent ?? false;
      const toast: Toast = { id: `lw-toast-${next}`, message: input.message, tone, key, persistent };
      const kept = toasts.filter((old) => {
        if (key === null || old.key !== key) return true;
        stopTimer(old.id);
        return false;
      });
      kept.push(toast);
      let over = kept.length - max;
      for (let i = 0; over > 0 && i < kept.length; ) {
        const old = kept[i] as Toast;
        if (old.persistent || old === toast) {
          i += 1;
          continue;
        }
        stopTimer(old.id);
        kept.splice(i, 1);
        over -= 1;
      }
      toasts = kept;
      const timeout = persistent ? 0 : (input.timeoutMs ?? (tone === 'error' ? errorTimeoutMs : 5000));
      if (timeout > 0) timers.set(toast.id, setTimer(() => store.dismiss(toast.id), timeout));
      emit();
      return toast.id;
    },
    dismiss(id) {
      stopTimer(id);
      if (!toasts.some((t) => t.id === id)) return;
      toasts = toasts.filter((t) => t.id !== id);
      emit();
    },
    clear(key) {
      const found = toasts.find((t) => t.key === key);
      if (found !== undefined) store.dismiss(found.id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}

/** The sentences of the toast presets. Pass your own for another language. */
export interface ToastWords {
  saved: string;
  failed: string;
  /** `{seconds}` is the wait that the server asks for. */
  rateLimited: string;
  rateLimitedNow: string;
  offline: string;
  network: string;
}

export const TOAST_WORDS: ToastWords = {
  saved: 'Saved.',
  failed: 'That did not work.',
  rateLimited: 'Too many requests. Try again in {seconds} s.',
  rateLimitedNow: 'Too many requests. Try again soon.',
  offline: 'You are offline. Changes wait until the connection is back.',
  network: 'The server did not answer. Check the connection.',
};

/** The keys of the condition toasts of the presets. */
export const TOAST_KEYS = { offline: 'lw.offline', network: 'lw.network', rateLimited: 'lw.rate-limited' } as const;

/** A failed call as the presets read it: an HTTP status, an optional wait and a message. */
export interface ToastableError {
  status?: number;
  /** Seconds from a `Retry-After` header. */
  retryAfter?: number | null;
  message?: string;
}

export interface ToastPresets {
  /** A write that landed. */
  saved(message?: string): string;
  /** A refused or failed action. `reason` is the sentence. Without it the general sentence shows. */
  failed(reason?: string): string;
  /** A 429 answer. A second one replaces the first. With a wait, the toast goes when the wait ends. */
  rateLimited(retryAfterSeconds?: number | null): string;
  /** The browser went offline. The toast stays until `online()`. */
  offline(): string;
  online(): void;
  /** The server did not answer. The toast stays until `reachable()`. */
  network(): string;
  reachable(): void;
  /** Picks the preset of an error: status 0 or no status is `network`, 429 is `rateLimited`, else `failed`. */
  error(err: unknown): string;
}

/** The toasts that every app raises the same way: saved, failed, rate limit, offline and no answer. */
export function toastPresets(store: ToastStore, words: Partial<ToastWords> = {}): ToastPresets {
  const w: ToastWords = { ...TOAST_WORDS, ...words };
  const presets: ToastPresets = {
    saved: (message) => store.push({ message: message ?? w.saved, tone: 'success' }),
    failed: (reason) => store.push({ message: reason ?? w.failed, tone: 'error' }),
    rateLimited(retryAfterSeconds) {
      const seconds = retryAfterSeconds ?? null;
      if (seconds === null) return store.push({ message: w.rateLimitedNow, tone: 'error', key: TOAST_KEYS.rateLimited });
      const whole = Math.ceil(seconds);
      return store.push({ message: w.rateLimited.replace('{seconds}', String(whole)), tone: 'error', key: TOAST_KEYS.rateLimited, timeoutMs: whole * 1000 });
    },
    offline: () => store.push({ message: w.offline, tone: 'error', key: TOAST_KEYS.offline, persistent: true }),
    online: () => store.clear(TOAST_KEYS.offline),
    network: () => store.push({ message: w.network, tone: 'error', key: TOAST_KEYS.network, persistent: true }),
    reachable: () => store.clear(TOAST_KEYS.network),
    error(err) {
      const e = (typeof err === 'object' && err !== null ? err : {}) as ToastableError;
      const status = typeof e.status === 'number' ? e.status : 0;
      if (status === 0) return presets.network();
      if (status === 429) return presets.rateLimited(e.retryAfter ?? null);
      return presets.failed(typeof e.message === 'string' && e.message !== '' ? e.message : undefined);
    },
  };
  return presets;
}

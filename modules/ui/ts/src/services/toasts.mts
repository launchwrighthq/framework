// The toast queue that the Toaster of both kits shows. It has no UI and no DOM, so a test or a
// non-UI module can push a toast through it.

export type ToastTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

/** The one button of a toast, such as Undo or Retry. */
export interface ToastAction {
  label: string;
  /** Runs on a press. The toast then goes, but a `persistent` toast stays until its condition ends. */
  onClick: () => void;
}

export interface Toast {
  id: string;
  message: string;
  /** A second line in the muted colour. */
  detail: string | null;
  tone: ToastTone;
  action: ToastAction | null;
  /** The key of a condition toast. A new toast with the same key replaces it. */
  key: string | null;
  /** A condition: no timer, and only `dismiss` or `clear(key)` removes it. */
  persistent: boolean;
  /** Work is under way: a spinner takes the place of the tone icon, with no timer and no close button. */
  busy: boolean;
}

export interface ToastInput {
  message: string;
  /** A second line in the muted colour, such as the cause of a failure. */
  detail?: string;
  tone?: ToastTone;
  action?: ToastAction;
  /** Milliseconds before the toast goes. 0 keeps it until dismissed. Default: 5000, and `errorTimeoutMs` of the store for `error`. */
  timeoutMs?: number;
  /** A toast with the same key replaces the old one, so one condition shows once. */
  key?: string;
  /** Reports a condition, for example "no connection". It has no timer, and the trim to `max` skips it. */
  persistent?: boolean;
  /** Work is under way: a spinner, no timer and no close button, and the trim to `max` skips it. */
  busy?: boolean;
}

/** What a toast shows in one state of `promise`: the message, or the parts of a toast. */
export type ToastState = string | Omit<ToastInput, 'key' | 'busy'>;

/** The three states of the toast of `promise`. The end states can read the value or the error. */
export interface ToastPromiseStates<T> {
  loading: ToastState;
  /** Default tone `success`. */
  success: ToastState | ((value: T) => ToastState);
  /** Default tone `error`. */
  error: ToastState | ((error: unknown) => ToastState);
}

export interface ToastStore {
  list(): readonly Toast[];
  /** Adds a toast and returns its id. Past `max` toasts, the oldest one that is not persistent or busy goes. */
  push(input: ToastInput): string;
  /** Replaces the content of a toast in place and starts its timer again. A toast that is gone stays gone. */
  update(id: string, input: Omit<ToastInput, 'key'>): void;
  /**
   * Shows one toast that moves from `loading` to `success` or `error` when `work` settles, and
   * returns `work`. The toast handles the rejection, so a caller that ignores the result is safe.
   */
  promise<T>(work: Promise<T>, states: ToastPromiseStates<T>): Promise<T>;
  dismiss(id: string): void;
  /** Removes the toast with this key, for example when the condition ends. */
  clear(key: string): void;
  /** Stops every timer until the returned call, which lets each one run its remaining time. */
  hold(): () => void;
  /** Calls `listener` after each change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** The time of an `error` toast with no `timeoutMs`, in milliseconds. */
export const ERROR_TOAST_MS = 10_000;

/** The time of another toast with no `timeoutMs`, in milliseconds. */
const TOAST_MS = 5000;

export interface ToastStoreOptions {
  max?: number;
  /** Milliseconds before an `error` toast with no `timeoutMs` goes. 0 keeps it until dismissed. Default `ERROR_TOAST_MS`. */
  errorTimeoutMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** The clock that measures the remaining time of a held toast, in milliseconds. Default `Date.now`. */
  now?: () => number;
}

interface ToastTimers {
  /** Starts the timer of `id`, in place of an earlier one. 0 ms starts none. */
  start(id: string, ms: number): void;
  stop(id: string): void;
  hold(): () => void;
}

function createToastTimers(options: ToastStoreOptions, expire: (id: string) => void): ToastTimers {
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const now = options.now ?? Date.now;
  const timers = new Map<string, { left: number; since: number; handle: unknown }>();
  let holds = 0;

  const run = (id: string, left: number): void => {
    timers.set(id, { left, since: now(), handle: setTimer(() => expire(id), left) });
  };
  const stop = (id: string): void => {
    const timer = timers.get(id);
    if (timer?.handle !== undefined) clearTimer(timer.handle);
    timers.delete(id);
  };
  const pause = (): void => {
    for (const timer of timers.values()) {
      clearTimer(timer.handle);
      timer.handle = undefined;
      timer.left = Math.max(1, timer.left - (now() - timer.since));
    }
  };
  const resume = (): void => {
    for (const [id, timer] of [...timers]) run(id, timer.left);
  };
  return {
    start(id, ms) {
      stop(id);
      if (ms <= 0) return;
      if (holds > 0) timers.set(id, { left: ms, since: now(), handle: undefined });
      else run(id, ms);
    },
    stop,
    hold() {
      holds += 1;
      if (holds === 1) pause();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holds -= 1;
        if (holds === 0) resume();
      };
    },
  };
}

function toToast(id: string, key: string | null, input: Omit<ToastInput, 'key'>): Toast {
  return {
    id,
    message: input.message,
    detail: input.detail ?? null,
    tone: input.tone ?? 'neutral',
    action: input.action ?? null,
    key,
    persistent: input.persistent ?? false,
    busy: input.busy ?? false,
  };
}

/** `toasts` without the oldest ones past `max`. A persistent, a busy and the newest toast stay. */
function trimToasts(toasts: readonly Toast[], max: number): readonly Toast[] {
  let over = toasts.length - max;
  return toasts.filter((toast, i) => {
    if (over <= 0 || toast.persistent || toast.busy || i === toasts.length - 1) return true;
    over -= 1;
    return false;
  });
}

function stateInput<V>(state: ToastState | ((value: V) => ToastState), value: V): Omit<ToastInput, 'key' | 'busy'> {
  const shown = typeof state === 'function' ? state(value) : state;
  return typeof shown === 'string' ? { message: shown } : shown;
}

export function createToastStore(options: ToastStoreOptions = {}): ToastStore {
  const max = options.max ?? 3;
  const errorTimeoutMs = options.errorTimeoutMs ?? ERROR_TOAST_MS;
  const listeners = new Set<() => void>();
  let toasts: readonly Toast[] = [];
  let next = 0;

  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const timers = createToastTimers(options, (id) => store.dismiss(id));
  const startTimer = (toast: Toast, timeoutMs: number | undefined): void => {
    const own = timeoutMs ?? (toast.tone === 'error' ? errorTimeoutMs : TOAST_MS);
    timers.start(toast.id, toast.persistent || toast.busy ? 0 : own);
  };

  const store: ToastStore = {
    list: () => toasts,
    push(input) {
      next += 1;
      const key = input.key ?? null;
      const toast = toToast(`lw-toast-${next}`, key, input);
      const others = toasts.filter((old) => key === null || old.key !== key);
      const kept = trimToasts([...others, toast], max);
      for (const old of toasts) if (!kept.includes(old)) timers.stop(old.id);
      toasts = kept;
      startTimer(toast, input.timeoutMs);
      emit();
      return toast.id;
    },
    update(id, input) {
      const old = toasts.find((t) => t.id === id);
      if (old === undefined) return;
      const toast = toToast(id, old.key, input);
      toasts = toasts.map((t) => (t === old ? toast : t));
      startTimer(toast, input.timeoutMs);
      emit();
    },
    promise(work, states) {
      const id = store.push({ ...stateInput(states.loading, undefined), busy: true });
      void work.then(
        (value) => store.update(id, { tone: 'success', ...stateInput(states.success, value) }),
        (error: unknown) => store.update(id, { tone: 'error', ...stateInput(states.error, error) }),
      );
      return work;
    },
    dismiss(id) {
      timers.stop(id);
      if (!toasts.some((t) => t.id === id)) return;
      toasts = toasts.filter((t) => t.id !== id);
      emit();
    },
    clear(key) {
      const found = toasts.find((t) => t.key === key);
      if (found !== undefined) store.dismiss(found.id);
    },
    hold: timers.hold,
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

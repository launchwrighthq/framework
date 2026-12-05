import { describe, expect, it } from 'vitest';
import { createToastStore, ERROR_TOAST_MS, TOAST_KEYS, TOAST_WORDS, toastPresets } from '../../../src/index.mts';
import { createToastStore as reactToastStore } from '../../../src/react/index.mts';
import { createToastStore as solidToastStore } from '../../../src/solid/index.mts';

function fakeTimers() {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  return {
    timers,
    setTimer: (fn: () => void, ms: number) => {
      next += 1;
      timers.set(next, { fn, ms });
      return next;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    fire(handle: number) {
      const timer = timers.get(handle);
      timers.delete(handle);
      timer?.fn();
    },
  };
}

describe('createToastStore', () => {
  it('pushes, notifies and times a neutral toast out', () => {
    const clock = fakeTimers();
    const store = createToastStore(clock);
    let changes = 0;
    const off = store.subscribe(() => (changes += 1));
    const saved = store.push({ message: 'Saved' });
    store.push({ message: 'Failed', tone: 'error' });
    expect(store.list().map((t) => [t.message, t.tone])).toEqual([
      ['Saved', 'neutral'],
      ['Failed', 'error'],
    ]);
    expect([...clock.timers.values()].map((t) => t.ms)).toEqual([5000, 10_000]);
    clock.fire(1);
    expect(store.list().map((t) => t.id)).not.toContain(saved);
    expect(changes).toBe(3);
    off();
    store.dismiss(store.list()[0]?.id ?? '');
    expect(store.list()).toEqual([]);
    expect(changes).toBe(3);
  });

  it('times an error toast out at 10 000 ms, and keeps a persistent one and one with timeoutMs 0', () => {
    const clock = fakeTimers();
    const store = createToastStore({ ...clock, max: 5 });
    const failed = store.push({ message: 'Failed', tone: 'error' });
    store.push({ message: 'Offline', tone: 'error', persistent: true });
    store.push({ message: 'Kept', tone: 'error', timeoutMs: 0 });
    store.push({ message: 'Short', tone: 'error', timeoutMs: 2000 });
    expect(ERROR_TOAST_MS).toBe(10_000);
    expect([...clock.timers.values()].map((t) => t.ms)).toEqual([10_000, 2000]);
    clock.fire(1);
    expect(store.list().map((t) => t.id)).not.toContain(failed);
    expect(store.list().map((t) => t.message)).toEqual(['Offline', 'Kept', 'Short']);
  });

  it('takes the time of an error toast from errorTimeoutMs, and 0 keeps it', () => {
    const [kept, quick] = [fakeTimers(), fakeTimers()];
    const keeping = createToastStore({ ...kept, errorTimeoutMs: 0 });
    keeping.push({ message: 'Failed', tone: 'error' });
    keeping.push({ message: 'Saved' });
    createToastStore({ ...quick, errorTimeoutMs: 3000 }).push({ message: 'Failed', tone: 'error' });
    expect([[...kept.timers.values()].map((t) => t.ms), [...quick.timers.values()].map((t) => t.ms)]).toEqual([[5000], [3000]]);
    expect(keeping.list().map((t) => t.message)).toEqual(['Failed', 'Saved']);
  });

  it('keeps at most `max` toasts and drops the timer of the oldest', () => {
    const clock = fakeTimers();
    const store = createToastStore({ ...clock, max: 2 });
    store.push({ message: 'a' });
    store.push({ message: 'b' });
    store.push({ message: 'c', timeoutMs: 0 });
    expect(store.list().map((t) => t.message)).toEqual(['b', 'c']);
    expect(clock.timers.size).toBe(1);
  });

  it('dismissing an unknown id changes nothing', () => {
    const store = createToastStore(fakeTimers());
    let changes = 0;
    store.subscribe(() => (changes += 1));
    store.dismiss('nope');
    expect(changes).toBe(0);
  });
});

describe('createToastStore keys and conditions', () => {
  it('replaces a toast that has the same key', () => {
    const clock = fakeTimers();
    const store = createToastStore(clock);
    store.push({ message: 'Retry in 5 s', key: 'limit', timeoutMs: 5000 });
    store.push({ message: 'Retry in 9 s', key: 'limit', timeoutMs: 9000 });
    expect(store.list().map((t) => t.message)).toEqual(['Retry in 9 s']);
    expect([...clock.timers.values()].map((t) => t.ms)).toEqual([9000]);
  });

  it('keeps a persistent toast without a timer past the max trim', () => {
    const clock = fakeTimers();
    const store = createToastStore({ ...clock, max: 2 });
    store.push({ message: 'Offline', key: 'offline', persistent: true, timeoutMs: 100 });
    store.push({ message: 'a' });
    store.push({ message: 'b' });
    expect(store.list().map((t) => t.message)).toEqual(['Offline', 'b']);
    expect([...clock.timers.values()].map((t) => t.ms)).toEqual([5000]);
  });

  it('clears the toast of a key when the condition ends', () => {
    const store = createToastStore(fakeTimers());
    store.push({ message: 'Offline', key: 'offline', persistent: true });
    store.clear('offline');
    store.clear('offline');
    expect(store.list()).toEqual([]);
  });
});

describe('toastPresets', () => {
  it('raises saved as success and failed as error', () => {
    const store = createToastStore(fakeTimers());
    const toast = toastPresets(store);
    toast.saved();
    toast.failed('The slug is taken.');
    expect(store.list().map((t) => [t.message, t.tone])).toEqual([
      [TOAST_WORDS.saved, 'success'],
      ['The slug is taken.', 'error'],
    ]);
  });

  it('times the rate limit toast with the wait of the server', () => {
    const clock = fakeTimers();
    const store = createToastStore(clock);
    toastPresets(store).rateLimited(2.4);
    expect(store.list()[0]?.message).toBe('Too many requests. Try again in 3 s.');
    expect([...clock.timers.values()].map((t) => t.ms)).toEqual([3000]);
  });

  it('holds the offline and network conditions until they end', () => {
    const store = createToastStore(fakeTimers());
    const toast = toastPresets(store, { offline: 'Keine Verbindung.' });
    toast.offline();
    toast.offline();
    toast.network();
    expect(store.list().map((t) => [t.key, t.persistent])).toEqual([
      [TOAST_KEYS.offline, true],
      [TOAST_KEYS.network, true],
    ]);
    expect(store.list()[0]?.message).toBe('Keine Verbindung.');
    toast.online();
    toast.reachable();
    expect(store.list()).toEqual([]);
  });

  it('picks the preset of an error by its status', () => {
    const store = createToastStore(fakeTimers());
    const toast = toastPresets(store);
    toast.error(new TypeError('fetch failed'));
    toast.error({ status: 429, retryAfter: 10 });
    toast.error({ status: 409, message: 'The role exists.' });
    expect(store.list().map((t) => t.key ?? t.message)).toEqual([TOAST_KEYS.network, TOAST_KEYS.rateLimited, 'The role exists.']);
  });
});

describe('createToastStore from the kit entries', () => {
  it('is the same store in the React and Solid kits', () => {
    expect(reactToastStore).toBe(createToastStore);
    expect(solidToastStore).toBe(createToastStore);
  });
});

import { describe, expect, it } from 'vitest';
import { createStaleReload, STALE_SETTLED_MS, staleReloadUrl, type StaleReloadStorage } from '../../../src/index.mts';

const NOW = 1_763_500_000_000;
const KEY = 'lw:test:stale';

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

function manualTimers() {
  const due: Array<{ fn: () => void; ms: number }> = [];
  return {
    due,
    setTimer: (fn: () => void, ms: number) => due.push({ fn, ms }),
    clearTimer: () => undefined,
    fire: () => due.splice(0).forEach((t) => t.fn()),
  };
}

function blockedStorage(error: Error): StaleReloadStorage {
  const fail = (): never => {
    throw error;
  };
  return { getItem: fail, setItem: fail, removeItem: fail };
}

function reloadOf(storage: StaleReloadStorage) {
  const navigated: string[] = [];
  const core = createStaleReload({
    key: KEY,
    storage,
    navigate: (url) => void navigated.push(url),
    location: { pathname: '/reader/42', search: '', hash: '' },
    history: { state: null, replaceState: () => undefined },
    now: () => NOW,
  });
  return { core, navigated };
}

describe('staleReloadUrl', () => {
  it.each([
    ['', '', `/p?b=${NOW}`],
    ['?b=1', '', `/p?b=${NOW}`],
    ['?tab=users&b=1&page=2', '', `/p?tab=users&page=2&b=${NOW}`],
    ['?tab=users', '#row-7', `/p?tab=users&b=${NOW}#row-7`],
  ])('builds the reload URL for search %j and hash %j', (search, hash, url) => {
    expect(staleReloadUrl({ pathname: '/p', search, hash }, NOW)).toBe(url);
  });
});

describe('createStaleReload', () => {
  it('navigates once per session and refuses a second reload after the flag is set', () => {
    const storage = memoryStorage();
    const first = reloadOf(storage);
    expect(first.core.reload()).toBe(true);
    expect(first.navigated).toEqual([`/reader/42?b=${NOW}`]);
    const next = reloadOf(storage);
    expect(next.core.reload()).toBe(false);
    expect(next.core.available()).toBe(false);
    expect(next.navigated).toEqual([]);
  });

  it('counts a storage that throws a DOMException as empty and reloads once per document', () => {
    const { core, navigated } = reloadOf(blockedStorage(new DOMException('blocked', 'SecurityError')));
    expect(core.available()).toBe(true);
    expect(core.reload()).toBe(true);
    expect(core.reload()).toBe(true);
    expect(navigated).toEqual([`/reader/42?b=${NOW}`]);
  });

  it('rethrows a storage error that is not a DOMException', () => {
    const { core } = reloadOf(blockedStorage(new TypeError('storage bug')));
    expect(() => core.reload()).toThrow('storage bug');
  });

  it('clears the flag when the settle timer fires on a document that did not reload', () => {
    const storage = memoryStorage();
    storage.setItem(KEY, '1');
    const timers = manualTimers();
    reloadOf(storage).core.arm({ target: new EventTarget(), ...timers });
    expect(timers.due.map((t) => t.ms)).toEqual([STALE_SETTLED_MS]);
    timers.fire();
    expect(storage.items.has(KEY)).toBe(false);
  });

  it('keeps the flag when the settle timer fires while the document reloads', () => {
    const storage = memoryStorage();
    const timers = manualTimers();
    const { core } = reloadOf(storage);
    core.arm({ target: new EventTarget(), ...timers });
    core.reload();
    timers.fire();
    expect(storage.items.get(KEY)).toBe('1');
  });
});

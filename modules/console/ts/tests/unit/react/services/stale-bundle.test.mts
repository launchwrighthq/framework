import { describe, expect, it } from 'vitest';
import { createStaleBundleReload, isStaleChunk } from '../../../../src/react/index.mts';

const NOW = 1_763_500_000_000;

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
  const due: Array<() => void> = [];
  return {
    setTimer: (fn: () => void) => due.push(fn),
    clearTimer: () => undefined,
    fire: () => due.splice(0).forEach((fn) => fn()),
  };
}

function page(search = '?tab=users', hash = '#row-7') {
  const navigated: string[] = [];
  const replaced: string[] = [];
  return {
    navigated,
    replaced,
    navigate: (url: string) => void navigated.push(url),
    location: { pathname: '/console/users', search, hash },
    history: { state: null, replaceState: (_state: unknown, _unused: string, url?: string | URL | null) => void replaced.push(String(url)) },
    now: () => NOW,
  };
}

describe('isStaleChunk', () => {
  it.each([
    ['Failed to fetch dynamically imported module: /a.js', true],
    ['error loading dynamically imported module', true],
    ['Importing a module script failed.', true],
    ['Unable to preload CSS for /assets/x.css', true],
    ['Cannot read properties of undefined', false],
  ])('reads "%s" as %s', (message, stale) => {
    expect(isStaleChunk(new Error(message))).toBe(stale);
  });
});

describe('createStaleBundleReload', () => {
  it('navigates once per tab and refuses a second reload in a new document', () => {
    const storage = memoryStorage();
    const first = page();
    const second = page();
    expect(createStaleBundleReload({ storage, ...first }).reload()).toBe(true);
    expect(createStaleBundleReload({ storage, ...second }).reload()).toBe(false);
    expect(first.navigated).toEqual([`/console/users?tab=users&b=${NOW}#row-7`]);
    expect(second.navigated).toEqual([]);
  });

  it('replaces an earlier b in the reload URL', () => {
    const at = page('?b=12&tab=users');
    createStaleBundleReload({ storage: memoryStorage(), ...at }).reload();
    expect(at.navigated).toEqual([`/console/users?tab=users&b=${NOW}#row-7`]);
  });

  it('removes b from the address bar when armed', () => {
    const at = page('?tab=users&b=12');
    const stop = createStaleBundleReload({ storage: memoryStorage(), ...at, ...manualTimers() }).arm(new EventTarget() as unknown as Window);
    stop();
    expect(at.replaced).toEqual(['/console/users?tab=users#row-7']);
  });

  it('clears the flag once a document lives the settle time', () => {
    const storage = memoryStorage();
    const timers = manualTimers();
    createStaleBundleReload({ storage, ...page() }).reload();
    const stop = createStaleBundleReload({ storage, ...page(), ...timers }).arm(new EventTarget() as unknown as Window);
    timers.fire();
    stop();
    expect(storage.items.size).toBe(0);
  });

  it('reloads on the vite:preloadError event of the target', () => {
    const target = new EventTarget();
    const at = page();
    const stale = createStaleBundleReload({ storage: memoryStorage(), ...at, ...manualTimers() });
    const stop = stale.arm(target as unknown as Window);
    target.dispatchEvent(new Event('vite:preloadError'));
    stop();
    expect(at.navigated).toHaveLength(1);
  });

  it('ignores the vite:preloadError event after the stop call', () => {
    const target = new EventTarget();
    const at = page();
    const stop = createStaleBundleReload({ storage: memoryStorage(), ...at, ...manualTimers() }).arm(target as unknown as Window);
    stop();
    target.dispatchEvent(new Event('vite:preloadError'));
    expect(at.navigated).toEqual([]);
  });
});

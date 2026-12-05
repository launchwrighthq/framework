import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { reloadOnStaleBundle, STALE_RELOAD_KEY, STALE_SETTLED_MS, type StaleBundleEnv } from '../../../src/index.mts';

function env(stored: Record<string, string> = {}, at = { pathname: '/articles/42', search: '?lang=de', hash: '#section-3' }) {
  const listeners: Array<() => void> = [];
  const data = new Map(Object.entries(stored));
  const navigated: string[] = [];
  const replaced: string[] = [];
  const e: StaleBundleEnv = {
    addEventListener: (_type, listener) => listeners.push(listener),
    navigate: (url) => void navigated.push(url),
    location: at,
    history: { state: { screen: 'reader' }, replaceState: (_state, _unused, url) => void replaced.push(String(url)) },
    storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) },
  };
  return { e, data, navigated, replaced, fire: () => listeners.forEach((l) => l()) };
}

describe('reloadOnStaleBundle', () => {
  it('navigates once on the first preload error of a session', async () => {
    const clock = fakeClock();
    const w = env();
    reloadOnStaleBundle({ env: w.e, clock });
    w.fire();
    w.fire();
    expect(w.navigated).toEqual([`/articles/42?lang=de&b=${clock.now()}#section-3`]);
    expect(w.data.get(STALE_RELOAD_KEY)).toBe('1');
    await clock.advance(STALE_SETTLED_MS);
  });

  it('replaces an earlier b and keeps the other query keys and the hash', async () => {
    const clock = fakeClock();
    const w = env({}, { pathname: '/', search: '?b=17&tab=new&x=1', hash: '#top' });
    const stale = reloadOnStaleBundle({ env: w.e, clock });
    expect(stale.recover()).toBe(true);
    expect(w.navigated).toEqual([`/?tab=new&x=1&b=${clock.now()}#top`]);
    await clock.advance(STALE_SETTLED_MS);
  });

  it('removes b from the address bar on start and keeps the history state', async () => {
    const clock = fakeClock();
    const w = env({}, { pathname: '/articles/42', search: '?lang=de&b=17', hash: '#section-3' });
    reloadOnStaleBundle({ env: w.e, clock });
    expect(w.replaced).toEqual(['/articles/42?lang=de#section-3']);
    await clock.advance(STALE_SETTLED_MS);
  });

  it('leaves an address bar with no b as it is', async () => {
    const clock = fakeClock();
    const w = env();
    reloadOnStaleBundle({ env: w.e, clock });
    expect(w.replaced).toEqual([]);
    await clock.advance(STALE_SETTLED_MS);
  });

  it('does not navigate again in a document after a spent reload, so a broken deploy cannot loop', async () => {
    const clock = fakeClock();
    const w = env({ [STALE_RELOAD_KEY]: '1' });
    const stale = reloadOnStaleBundle({ env: w.e, clock });
    expect(stale.recover()).toBe(false);
    expect(stale.available()).toBe(false);
    expect(w.navigated).toEqual([]);
    await clock.advance(STALE_SETTLED_MS);
  });

  it('clears the flag after the new document runs for the settled time', async () => {
    const clock = fakeClock();
    const w = env({ [STALE_RELOAD_KEY]: '1' });
    const stale = reloadOnStaleBundle({ env: w.e, clock });
    await clock.advance(STALE_SETTLED_MS);
    expect(w.data.has(STALE_RELOAD_KEY)).toBe(false);
    expect(stale.recover()).toBe(true);
    expect(w.navigated).toHaveLength(1);
  });

  it('reads a storage that throws a DOMException as empty', async () => {
    const clock = fakeClock();
    const w = env();
    const blocked = () => {
      throw new DOMException('blocked site data', 'SecurityError');
    };
    const stale = reloadOnStaleBundle({ env: { ...w.e, storage: { getItem: blocked, setItem: blocked, removeItem: blocked } }, clock });
    expect(stale.available()).toBe(true);
    expect(stale.recover()).toBe(true);
    expect(w.navigated).toHaveLength(1);
    await clock.advance(STALE_SETTLED_MS);
  });
});

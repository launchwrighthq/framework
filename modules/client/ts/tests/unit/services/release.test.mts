// The release watch: the bundle release against x-lw-release, once per release per session.
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReleaseWatch, NOTIFIED_KEY, PAYLOAD_ID, RELEASE_HEADER, serializeJson } from '../../../src/index.mts';

const A = '1841-aaaaaaa';
const B = '1842-bbbbbbb';
const C = '1843-ccccccc';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('createReleaseWatch', () => {
  it('takes the bundle release and turns outdated on another release', () => {
    vi.stubEnv('LW_RELEASE', A);
    const watch = createReleaseWatch({ storage: null });
    const seen: boolean[] = [];
    watch.subscribe((s) => seen.push(s.outdated));
    watch.observe(A);
    watch.observe(null);
    watch.observe('');
    expect(watch.get()).toEqual({ build: A, outdated: false, notice: false });
    watch.observeResponse(new Response(null, { headers: { [RELEASE_HEADER]: B } }));
    watch.observe(B);
    expect(watch.get()).toEqual({ build: A, latest: B, outdated: true, notice: true });
    expect(seen).toEqual([true]);
  });

  it('counts an older release as a difference too', () => {
    vi.stubEnv('LW_RELEASE', B);
    const watch = createReleaseWatch({ storage: null });
    watch.observe(A);
    expect(watch.get()).toMatchObject({ latest: A, outdated: true });
  });

  it('never marks a dev bundle as outdated', () => {
    vi.stubEnv('LW_RELEASE', '');
    const watch = createReleaseWatch({ storage: null });
    watch.observe(B);
    expect(watch.get()).toEqual({ build: 'dev', outdated: false, notice: false });
  });

  it('shows the notice once per release across a reload that keeps the bundle', () => {
    vi.stubEnv('LW_RELEASE', A);
    const storage = memoryStorage();
    const first = createReleaseWatch({ storage });
    first.observe(B);
    expect(first.get().notice).toBe(true);
    expect(storage.items.get(NOTIFIED_KEY)).toBe(B);
    const reloaded = createReleaseWatch({ storage });
    reloaded.observe(B);
    expect(reloaded.get()).toEqual({ build: A, latest: B, outdated: true, notice: false });
    reloaded.observe(C);
    expect(reloaded.get().notice).toBe(true);
  });

  it('keeps working when the storage refuses every access', () => {
    vi.stubEnv('LW_RELEASE', A);
    const refuse = (): never => {
      throw new DOMException('denied', 'SecurityError');
    };
    const watch = createReleaseWatch({ storage: { getItem: refuse, setItem: refuse } });
    watch.observe(B);
    expect(watch.get().notice).toBe(true);
  });

  it('hides the notice on dismiss until another release comes', () => {
    vi.stubEnv('LW_RELEASE', A);
    const watch = createReleaseWatch({ storage: null });
    watch.observe(B);
    watch.dismiss();
    expect(watch.get()).toEqual({ build: A, latest: B, outdated: true, notice: false });
    watch.observe(C);
    expect(watch.get().notice).toBe(true);
  });

  it('reads the server release of the page payload of a document', () => {
    vi.stubEnv('LW_RELEASE', A);
    const payload = { page: 'home', ssr: true, data: null, locale: 'en', params: {}, query: {}, path: '/', settings: { release: B, telegramAuthPath: '/t', claimParam: 'c' } };
    const doc = new JSDOM(`<script type="application/json" id="${PAYLOAD_ID}">${serializeJson(payload)}</script>`).window.document;
    const watch = createReleaseWatch({ storage: null });
    watch.observeDocument(new JSDOM('<p>no payload</p>').window.document);
    expect(watch.get().outdated).toBe(false);
    watch.observeDocument(doc);
    expect(watch.get()).toMatchObject({ latest: B, notice: true });
  });
});

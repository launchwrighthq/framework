// The enter route of a magic link: the token leaves the address bar before the one post, a good
// token opens the console, and every refusal draws the same expired screen.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConsoleApp,
  ConsoleEnter,
  consolePage,
  createMemoryHistory,
  english,
  type FragmentSource,
  fragmentToken,
  type PageEntry,
  rememberReturn,
  RETURN_KEY,
  RETURN_MAX_AGE_MS,
  type ReturnStore,
  returnPath,
} from '../../../../src/react/index.mts';
import { createConsoleSignInClient } from '../../../../src/react/services/sign-in-client.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

const HOME: PageEntry = { page: { meta: consolePage({ path: '/', permission: null, kinds: ['member'], nav: { group: 'overview', label: 'Overview' } }), default: () => <p>member home</p> } };

/** A fragment that records the order of the read, the clear and the posts. */
function fragment(hash: string, log: string[]): FragmentSource {
  let current = hash;
  return {
    read: () => current,
    clear: () => {
      current = '';
      log.push('clear');
    },
  };
}

/** The auth routes: `/auth/enter` takes the token `good` once. */
function fakeAuth(log: string[], session: { live: boolean }) {
  const spent = new Set<string>();
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'http://member.test').pathname;
    if (path !== '/auth/enter') return Response.json({ error: { code: 'http.not_found', message: 'no' } }, { status: 404 });
    const { token } = JSON.parse(String(init?.body)) as { token: string };
    log.push(`post ${token}`);
    if (token !== 'good' || spent.has(token)) return Response.json({ error: { code: 'auth.link.invalid', message: 'no' } }, { status: 401 });
    spent.add(token);
    session.live = true;
    return new Response(null, { status: 204 });
  };
  return createConsoleSignInClient({ fetch, cookies: () => '__Host-lw_csrf=tok-1' });
}

function consoleApi(session: { live: boolean }) {
  return fakeApi([
    (c) => (c.path !== '/me' ? undefined : session.live ? { body: meOf(['console.enter'], { kind: 'member' }) } : { status: 401, body: { error: { code: 'auth.required', message: 'no' } } }),
    preferenceRoutes,
  ]);
}

/** A store of the remembered page in memory. */
function memoryStore(): ReturnStore & { held: Map<string, string> } {
  const held = new Map<string, string>();
  return { held, getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v), removeItem: (k) => void held.delete(k) };
}

function renderEnter(hash: string, log: string[], session = { live: false }, opts: { at?: string; store?: ReturnStore | null } = {}) {
  const history = createMemoryHistory(opts.at ?? '/enter');
  const auth = fakeAuth(log, session);
  render(
    <ConsoleApp
      kind="member"
      pages={[HOME]}
      client={consoleApi(session).client}
      history={history}
      signIn={false}
      enter={{ client: auth, fragment: fragment(hash, log), returnStore: opts.store ?? null }}
      staleBundle={false}
      brand="Acme members"
    />,
  );
  return history;
}

describe('ConsoleApp enter route', () => {
  it('clears the token from the address bar, posts it once and opens the console', async () => {
    const log: string[] = [];
    const history = renderEnter('#t=good', log);
    expect(screen.getByTestId('console-loading').textContent).toContain('Signing in');
    expect(await screen.findByText('member home')).toBeTruthy();
    expect(log).toEqual(['clear', 'post good']);
    expect(history.location()).toEqual({ pathname: '/', search: '' });
  });

  it('draws the expired screen for a refused token', async () => {
    const log: string[] = [];
    renderEnter('#t=spent', log);
    const screenEl = await screen.findByTestId('console-enter-expired');
    expect(screenEl.textContent).toContain('Link is expired');
    expect(log).toEqual(['clear', 'post spent']);
  });

  it('draws the same expired screen with no token and posts nothing', async () => {
    const log: string[] = [];
    renderEnter('', log);
    expect(await screen.findByTestId('console-enter-expired')).toBeTruthy();
    expect(log).toEqual(['clear']);
  });

  it('opens the home link from the expired screen', async () => {
    const opened: string[] = [];
    const log: string[] = [];
    render(<ConsoleEnter client={{ enter: () => Promise.reject(new Error('refused')) }} t={english} onEntered={() => undefined} home="https://example.com/" fragment={fragment('#t=bad', log)} go={(href) => opened.push(href)} />);
    await screen.findByTestId('console-enter-expired');
    fireEvent.click(screen.getByRole('button', { name: 'Go home' }));
    expect(opened).toEqual(['https://example.com/']);
  });
});

describe('ConsoleApp enter route return', () => {
  it('opens the page of the next param after a good token', async () => {
    const history = renderEnter('#t=good', [], { live: false }, { at: `/enter?next=${encodeURIComponent('/oauth/authorize?state=s-1&client_id=c1')}` });
    await waitFor(() => expect(history.location()).toEqual({ pathname: '/oauth/authorize', search: '?state=s-1&client_id=c1' }));
  });

  it('remembers the page of the signed-out screen and opens it once after a link', async () => {
    const store = memoryStore();
    const session = { live: false };
    renderEnter('', [], session, { at: '/oauth/authorize?state=s-1', store });
    const out = await screen.findByTestId('console-signed-out');
    expect(out.textContent).toContain('Open a new sign-in link');
    expect(store.held.get(RETURN_KEY)).toMatch(/^\d+ \/oauth\/authorize\?state=s-1$/);
    cleanup();
    const history = renderEnter('#t=good', [], session, { store });
    await waitFor(() => expect(history.location()).toEqual({ pathname: '/oauth/authorize', search: '?state=s-1' }));
    expect(store.held.size).toBe(0);
  });
});

describe('returnPath', () => {
  const NOW = 1_800_000_000_000;
  const remembered = (path: string, age = 0): ReturnStore => {
    const store = memoryStore();
    rememberReturn(path, { store, now: () => NOW - age });
    return store;
  };

  it('gives the console path of next, else the remembered page, else /', () => {
    expect(returnPath('?next=%2Flinks%3Fq%3D1', '/enter', { store: null })).toBe('/links?q=1');
    expect(returnPath('', '/enter', { store: remembered('/links'), now: () => NOW })).toBe('/links');
    expect(returnPath('', '/enter', { store: memoryStore(), now: () => NOW })).toBe('/');
  });

  it.each(['//evil.example/x', 'https://evil.example/x', '/\\evil.example', '/enter', '/enter?next=%2Flinks'])('gives / for the page %s', (next) => {
    expect(returnPath(`?next=${encodeURIComponent(next)}`, '/enter', { store: null })).toBe('/');
    expect(returnPath('', '/enter', { store: remembered(next), now: () => NOW })).toBe('/');
  });

  it('gives / for a page remembered more than 15 minutes ago, and spends it', () => {
    const store = remembered('/links', RETURN_MAX_AGE_MS + 1);
    expect(returnPath('', '/enter', { store, now: () => NOW })).toBe('/');
    expect(store.getItem(RETURN_KEY)).toBeNull();
  });

  it('spends the remembered page when next wins', () => {
    const store = remembered('/links');
    expect(returnPath('?next=%2Fgoals', '/enter', { store, now: () => NOW })).toBe('/goals');
    expect(store.getItem(RETURN_KEY)).toBeNull();
  });

  it('remembers nothing for /', () => {
    const store = memoryStore();
    rememberReturn('/', { store });
    expect(store.held.size).toBe(0);
  });
});

describe('fragmentToken', () => {
  it('reads the t value of the fragment and nothing else', () => {
    expect(fragmentToken('#t=abc-_1')).toBe('abc-_1');
    expect(fragmentToken('#x=1&t=z')).toBe('z');
    expect(fragmentToken('#t=')).toBeNull();
    expect(fragmentToken('')).toBeNull();
  });
});

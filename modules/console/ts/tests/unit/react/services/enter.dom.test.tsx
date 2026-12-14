// The enter route of a magic link: the token leaves the address bar before the one post, a good
// token opens the console, and every refusal draws the same expired screen.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, ConsoleEnter, consolePage, createMemoryHistory, english, type FragmentSource, fragmentToken, type PageEntry } from '../../../../src/react/index.mts';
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

function renderEnter(hash: string, log: string[], session = { live: false }) {
  const history = createMemoryHistory('/enter');
  const auth = fakeAuth(log, session);
  render(
    <ConsoleApp
      kind="member"
      pages={[HOME]}
      client={consoleApi(session).client}
      history={history}
      signIn={false}
      enter={{ client: auth, fragment: fragment(hash, log) }}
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

describe('fragmentToken', () => {
  it('reads the t value of the fragment and nothing else', () => {
    expect(fragmentToken('#t=abc-_1')).toBe('abc-_1');
    expect(fragmentToken('#x=1&t=z')).toBe('z');
    expect(fragmentToken('#t=')).toBeNull();
    expect(fragmentToken('')).toBeNull();
  });
});

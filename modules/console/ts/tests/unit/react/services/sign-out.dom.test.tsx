// The sign-out button of the sidebar footer: it posts `/auth/sign-out` with the CSRF
// header, then opens the sign-in route; a failure keeps the page and shows an error toast.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, type PageEntry } from '../../../../src/react/index.mts';
import { createConsoleSignInClient } from '../../../../src/react/services/sign-in-client.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

const HOME: PageEntry = { page: { meta: consolePage({ path: '/', permission: null }), default: () => <p>home page</p> } };

interface AuthCall {
  method: string;
  path: string;
  csrf: string | null;
}

/** A fetch for the `auth` routes: `/auth/sign-out` answers with `status`, and the session ends on 204. */
function fakeAuth(session: { live: boolean }, status = 204) {
  const calls: AuthCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'http://console.test').pathname;
    calls.push({ method: init?.method ?? 'GET', path, csrf: new Headers(init?.headers).get('x-csrf-token') });
    if (path === '/auth/options') return Response.json({ default: 'password', methods: ['password'] });
    if (path !== '/auth/sign-out') return Response.json({ error: { code: 'http.not_found', message: 'no answer' } }, { status: 404 });
    if (status === 204) {
      session.live = false;
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: { code: 'http.unavailable', message: 'Failed to fetch' } }, { status });
  };
  return { client: createConsoleSignInClient({ fetch, cookies: () => '__Host-lw_csrf=tok-1' }), calls };
}

/** The console API: `me` answers 401 once the session ended. */
function consoleApi(session: { live: boolean }) {
  return fakeApi([
    (c) => (c.path !== '/me' ? undefined : session.live ? { body: meOf(['console.enter']) } : { status: 401, body: { error: { code: 'api.auth.required', message: 'no' } } }),
    preferenceRoutes,
  ]);
}

describe('ConsoleApp sign-out button', () => {
  it('posts the sign-out with the CSRF header and opens the sign-in route', async () => {
    const session = { live: true };
    const auth = fakeAuth(session);
    const api = consoleApi(session);
    const history = createMemoryHistory('/');
    render(<ConsoleApp pages={[HOME]} client={api.client} history={history} signIn={{ client: auth.client }} staleBundle={false} />);
    await screen.findByText('home page');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByTestId('console-sign-in')).toBeTruthy();
    expect(history.location()).toEqual({ pathname: '/sign-in', search: '' });
    expect(auth.calls.filter((c) => c.method === 'POST')).toEqual([{ method: 'POST', path: '/auth/sign-out', csrf: 'tok-1' }]);
    await expect(api.client.get('/me')).rejects.toMatchObject({ status: 401 });
  });

  it('keeps the page and shows an error toast when the sign-out fails', async () => {
    const session = { live: true };
    const auth = fakeAuth(session, 503);
    const history = createMemoryHistory('/');
    render(<ConsoleApp pages={[HOME]} client={consoleApi(session).client} history={history} signIn={{ client: auth.client }} staleBundle={false} />);
    await screen.findByText('home page');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('The sign-out failed: Failed to fetch')).toBeTruthy();
    expect(screen.getByText('home page')).toBeTruthy();
    expect(history.location().pathname).toBe('/');
  });

  it('opens the sign-in route when the session had already ended', async () => {
    const session = { live: true };
    const auth = fakeAuth(session, 401);
    const history = createMemoryHistory('/');
    render(<ConsoleApp pages={[HOME]} client={consoleApi(session).client} history={history} signIn={{ client: auth.client }} staleBundle={false} />);
    await screen.findByText('home page');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByTestId('console-sign-in')).toBeTruthy();
    expect(history.location().pathname).toBe('/sign-in');
  });

  it('shows the signed-out screen and calls onUnauthorized when the sign-in route is off', async () => {
    const session = { live: true };
    const auth = fakeAuth(session);
    const ended: string[] = [];
    render(
      <ConsoleApp
        pages={[HOME]}
        client={consoleApi(session).client}
        history={createMemoryHistory('/')}
        signIn={false}
        signOut={{ client: auth.client }}
        onUnauthorized={() => ended.push('end')}
        staleBundle={false}
      />,
    );
    await screen.findByText('home page');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByTestId('console-signed-out')).toBeTruthy();
    expect(ended).toEqual(['end']);
  });

  it('has no sign-out button when the project turns it off', async () => {
    const session = { live: true };
    render(<ConsoleApp pages={[HOME]} client={consoleApi(session).client} history={createMemoryHistory('/')} signOut={false} staleBundle={false} />);
    await screen.findByText('home page');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull());
  });
});

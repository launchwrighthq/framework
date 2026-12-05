// The console sign-in route: password, the TOTP step of `auth`,
// the refusals, and the signed-out screen that links to the route.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, type PageEntry } from '../../../../src/react/index.mts';
import { createConsoleSignInClient } from '../../../../src/react/services/sign-in-client.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

interface AuthCall {
  path: string;
  body: unknown;
  csrf: string | null;
}

type AuthAnswer = { status?: number; body: unknown };

/** A fetch for the `auth` routes that answers from `answers` by path, in order, and records each call. */
function fakeAuth(answers: Record<string, AuthAnswer[]>, methods = ['magic-link', 'password'], names = false) {
  const calls: AuthCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const headers = new Headers(init?.headers);
    calls.push({ path, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined, csrf: headers.get('x-csrf-token') });
    if (path === '/auth/options') return Response.json({ default: 'magic-link', methods, ...(names ? { password: { names: true } } : {}) });
    const answer = answers[path]?.shift();
    if (answer === undefined) return Response.json({ error: { code: 'http.not_found', message: 'no answer' } }, { status: 404 });
    return Response.json(answer.body, { status: answer.status ?? 200 });
  };
  return { client: createConsoleSignInClient({ fetch, cookies: () => 'theme=dark; __Host-lw_csrf=tok-1' }), calls };
}

const HOME: PageEntry = { page: { meta: consolePage({ path: '/', permission: null }), default: () => <p>home page</p> } };
const ROLES_PAGE: PageEntry = { page: { meta: consolePage({ path: '/roles', permission: null }), default: () => <p>roles page</p> } };

/** A console API whose `me` answers 401 until `signedIn.value` is true. */
function consoleApi(signedIn: { value: boolean }) {
  return fakeApi([
    (c) => (c.path !== '/me' ? undefined : signedIn.value ? { body: meOf(['console.enter']) } : { status: 401, body: { error: { code: 'api.auth.required', message: 'no' } } }),
    preferenceRoutes,
  ]);
}

function fillPassword(email: string, password: string): void {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('console sign-in route', () => {
  it('draws the brand, the title and a full-width submit in the screen frame', async () => {
    const auth = fakeAuth({});
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: false }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} brand="Podcasts" />);
    const frame = await screen.findByTestId('console-sign-in');
    expect(frame.classList.contains('lw-console-screen')).toBe(true);
    expect(frame.querySelector('.lw-console-screen-brand')?.textContent).toBe('PPodcasts');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Sign in to the console');
    expect(screen.getByText('Use the email and the password of your operator account.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' }).closest('.lw-console-screen-form')).not.toBeNull();
  });

  it('signs in with a password, sends the CSRF header and opens the next page', async () => {
    const signedIn = { value: false };
    const auth = fakeAuth({ '/auth/password': [{ body: { sessionId: 's-1', userId: 'u-1' } }] });
    const history = createMemoryHistory('/sign-in?next=%2Froles');
    render(<ConsoleApp pages={[HOME, ROLES_PAGE]} client={consoleApi(signedIn).client} history={history} signIn={{ client: auth.client }} />);
    await screen.findByTestId('console-sign-in-password');
    signedIn.value = true;
    fillPassword(' op@example.com ', 'secret-1');
    expect(await screen.findByText('roles page')).toBeTruthy();
    expect(history.location()).toEqual({ pathname: '/roles', search: '' });
    expect(auth.calls.map((c) => c.path)).toEqual(['/auth/options', '/auth/password']);
    expect(auth.calls[1]).toEqual({ path: '/auth/password', body: { email: 'op@example.com', password: 'secret-1' }, csrf: 'tok-1' });
  });

  it('asks for the TOTP code when auth asks for the second factor', async () => {
    const signedIn = { value: false };
    const auth = fakeAuth({
      '/auth/password': [{ body: { secondFactor: 'totp' } }],
      '/auth/totp/verify': [{ status: 401, body: { error: { code: 'auth.totp.invalid', message: 'The code is not valid' } } }, { body: { sessionId: 's-1', userId: 'u-1' } }],
    });
    const history = createMemoryHistory('/sign-in');
    render(<ConsoleApp pages={[HOME]} client={consoleApi(signedIn).client} history={history} signIn={{ client: auth.client }} />);
    await screen.findByTestId('console-sign-in-password');
    fillPassword('op@example.com', 'secret-1');
    await screen.findByTestId('console-sign-in-totp');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '111 111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('The code is not valid. Try again.')).toBeTruthy();
    signedIn.value = true;
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('home page')).toBeTruthy();
    expect(auth.calls.filter((c) => c.path === '/auth/totp/verify').map((c) => c.body)).toEqual([{ code: '111111' }, { code: '123456' }]);
  });

  it('takes a recovery code in the TOTP step', async () => {
    const auth = fakeAuth({ '/auth/password': [{ body: { secondFactor: 'totp' } }], '/auth/totp/verify': [{ body: { sessionId: 's-1' } }] });
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: true }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    await screen.findByTestId('console-sign-in-password');
    fillPassword('op@example.com', 'secret-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
    fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: ' abcd-efgh ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('home page')).toBeTruthy();
    expect(auth.calls.at(-1)?.body).toEqual({ recoveryCode: 'abcd-efgh' });
  });

  it('goes back to the password step when the second-factor step expired', async () => {
    const auth = fakeAuth({
      '/auth/password': [{ body: { secondFactor: 'totp' } }],
      '/auth/totp/verify': [{ status: 401, body: { error: { code: 'auth.challenge.invalid', message: 'expired' } } }],
    });
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: false }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    await screen.findByTestId('console-sign-in-password');
    fillPassword('op@example.com', 'secret-1');
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('The second step expired. Sign in again.')).toBeTruthy();
    expect(screen.getByTestId('console-sign-in-password')).toBeTruthy();
  });

  it('shows a wrong password, a blocked account and a rate limit', async () => {
    const auth = fakeAuth({
      '/auth/password': [
        { status: 401, body: { error: { code: 'auth.credentials.invalid', message: 'no' } } },
        { status: 403, body: { error: { code: 'auth.user.blocked', message: 'no' } } },
        { status: 429, body: { error: { code: 'http.rate_limited', message: 'slow down' } } },
      ],
    });
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: false }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    await screen.findByTestId('console-sign-in-password');
    fillPassword('op@example.com', 'wrong');
    expect(await screen.findByText('The email or the password is wrong.')).toBeTruthy();
    fillPassword('op@example.com', 'wrong');
    expect(await screen.findByText('This account is blocked.')).toBeTruthy();
    fillPassword('op@example.com', 'wrong');
    expect(await screen.findByText('Too many tries. Wait a minute and try again.')).toBeTruthy();
  });

  it('warns when the password method of auth is off', async () => {
    const auth = fakeAuth({}, ['magic-link']);
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: false }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    expect(await screen.findByText('Password sign-in is off. Ask an owner to turn on the password method of auth.')).toBeTruthy();
  });

  it('opens the sign-in route from the signed-out screen with the page to come back to', async () => {
    const auth = fakeAuth({});
    const history = createMemoryHistory('/roles?tab=2');
    render(<ConsoleApp pages={[HOME, ROLES_PAGE]} client={consoleApi({ value: false }).client} history={history} signIn={{ client: auth.client }} />);
    const out = await screen.findByTestId('console-signed-out');
    expect(out.textContent).toContain('Your session ended. Sign in again.');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByTestId('console-sign-in');
    expect(history.location()).toEqual({ pathname: '/sign-in', search: `?next=${encodeURIComponent('/roles?tab=2')}` });
  });

  it('keeps an email field when auth takes no user names', async () => {
    const auth = fakeAuth({});
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: false }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    await screen.findByTestId('console-sign-in-password');
    const field = screen.getByLabelText('Email');
    expect(field.getAttribute('type')).toBe('email');
    expect(field.getAttribute('autocomplete')).toBe('username');
  });

  it('takes a user name in a text field when auth turns names on', async () => {
    const signedIn = { value: false };
    const auth = fakeAuth({ '/auth/password': [{ body: { sessionId: 's-1', userId: 'u-1' } }] }, ['password'], true);
    render(<ConsoleApp pages={[HOME]} client={consoleApi(signedIn).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    const field = await screen.findByLabelText('Email or user name');
    expect(field.getAttribute('type')).toBe('text');
    expect(field.getAttribute('autocomplete')).toBe('username');
    signedIn.value = true;
    fireEvent.change(field, { target: { value: ' admin ' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('home page')).toBeTruthy();
    expect(auth.calls.find((c) => c.path === '/auth/password')?.body).toEqual({ email: 'admin', password: 'secret-1' });
  });

  it('names the user name in the refusals when auth turns names on', async () => {
    const auth = fakeAuth(
      {
        '/auth/password': [
          { status: 401, body: { error: { code: 'auth.credentials.invalid', message: 'no' } } },
          { status: 400, body: { error: { code: 'auth.input.invalid', message: 'no' } } },
        ],
      },
      ['password'],
      true,
    );
    render(<ConsoleApp pages={[HOME]} client={consoleApi({ value: false }).client} history={createMemoryHistory('/sign-in')} signIn={{ client: auth.client }} />);
    const field = await screen.findByLabelText('Email or user name');
    const send = (value: string): void => {
      fireEvent.change(field, { target: { value } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    };
    send('admnin');
    expect(await screen.findByText('The email, the user name or the password is wrong.')).toBeTruthy();
    send('ops lead');
    expect(await screen.findByText('A user name has letters, digits, dots, dashes and underscores.')).toBeTruthy();
  });

  it('has no sign-in button and no route when the project turns it off', async () => {
    const pages = [HOME, { page: { meta: consolePage({ path: '/sign-in', permission: null }), default: () => <p>own sign-in page</p> } }];
    const { unmount } = render(<ConsoleApp pages={pages} client={consoleApi({ value: false }).client} history={createMemoryHistory('/')} signIn={false} />);
    await screen.findByTestId('console-signed-out');
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    unmount();
    render(<ConsoleApp pages={pages} client={consoleApi({ value: true }).client} history={createMemoryHistory('/sign-in')} signIn={false} />);
    expect(await screen.findByText('own sign-in page')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('console-sign-in')).toBeNull());
  });
});

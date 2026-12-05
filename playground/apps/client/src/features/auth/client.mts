// The auth client of the sign-in pages. `createClientFetch` sends the session cookie and the CSRF
// header of `http`. Set `prefix` when the project moves the auth routes (`auth.routes.prefix`).
import { createClientFetch, CSRF_COOKIE, CSRF_HEADER, type LoadArgs, type RawApi } from '@launchwrighthq/client';
import { type AuthClient, createAuthClient } from '@launchwrighthq/auth/ui/solid';
import { watchedFetch } from '../../release.mts';

const PREFIX = '/account/auth';

export const authClient = createAuthClient({ fetch: createClientFetch({ fetch: watchedFetch }), prefix: PREFIX });

/** The value of cookie `name` in a `Cookie` or `Set-Cookie` text, or undefined. */
function cookieValue(text: string, name: string): string | undefined {
  for (const part of text.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/**
 * The fetch of a server render for the auth routes. A write repeats the CSRF cookie in its header,
 * as the browser client does. A first visit has no CSRF cookie yet: a safe call mints one, and the
 * document passes that cookie on to the browser.
 */
function serverAuthFetch(api: RawApi, request: Request): (url: string, init?: RequestInit) => Promise<Response> {
  const incoming = request.headers.get('cookie') ?? '';
  let token: Promise<string> | undefined;
  const csrf = (): Promise<string> =>
    (token ??= (async () => {
      const known = cookieValue(incoming, CSRF_COOKIE);
      if (known !== undefined) return known;
      const res = await api.fetch(`${PREFIX}/options`);
      const minted = res.headers
        .getSetCookie()
        .map((line) => cookieValue(line, CSRF_COOKIE))
        .find((v) => v !== undefined);
      if (minted === undefined) throw new Error(`GET ${PREFIX}/options set no ${CSRF_COOKIE} cookie`);
      return minted;
    })());
  return async (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') return api.fetch(url, init);
    const value = await csrf();
    const headers = new Headers(init?.headers);
    headers.set(CSRF_HEADER, value);
    if (cookieValue(incoming, CSRF_COOKIE) === undefined) headers.set('cookie', incoming === '' ? `${CSRF_COOKIE}=${value}` : `${incoming}; ${CSRF_COOKIE}=${value}`);
    return api.fetch(url, { ...init, headers });
  };
}

/**
 * The auth client of a page `load`. On the server it calls the app in the same process with the
 * reader's cookies. In the browser it is `authClient`.
 */
export function loadAuthClient(args: Pick<LoadArgs, 'api' | 'request'>): AuthClient {
  const request = args.request;
  if (request === undefined) return authClient;
  return createAuthClient({ fetch: serverAuthFetch(args.api as RawApi, request), prefix: PREFIX });
}

import { describe, expect, it } from 'vitest';
import { QA_SESSION_PATH, sessionCookies, webSession } from '../../../../src/ssr/services/web-session.mts';

const ORIGIN = 'http://127.0.0.1:4100';

/** A fetch that answers every call with `res` and records the URL and the body. */
function answering(res: Response): { fetcher: typeof fetch; calls: Array<{ url: string; body: unknown }> } {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return res;
  }) as typeof fetch;
  return { fetcher, calls };
}

describe('sessionCookies', () => {
  it('reads the name, value and flags of each Set-Cookie header for the host of the origin', () => {
    const headers = new Headers();
    headers.append('set-cookie', '__Host-lw_session=abc; Path=/; Secure; HttpOnly; SameSite=Lax');
    headers.append('set-cookie', 'lw_csrf=x=y; Path=/');
    expect(sessionCookies(new Response(null, { headers }), ORIGIN)).toEqual([
      { name: '__Host-lw_session', value: 'abc', domain: '127.0.0.1', path: '/', secure: true, httpOnly: true },
      { name: 'lw_csrf', value: 'x=y', domain: '127.0.0.1', path: '/', secure: false, httpOnly: false },
    ]);
  });
});

describe('webSession', () => {
  it('posts the persona to the QA session route and returns its cookie', async () => {
    const { fetcher, calls } = answering(new Response('{}', { headers: { 'set-cookie': 'lw_session=t1; Path=/' } }));
    expect(await webSession(ORIGIN, 'reader', fetcher)).toEqual([{ name: 'lw_session', value: 't1', domain: '127.0.0.1', path: '/', secure: false, httpOnly: false }]);
    expect(calls).toEqual([{ url: `${ORIGIN}${QA_SESSION_PATH}`, body: { persona: 'reader' } }]);
  });

  it('returns no cookie when the app mounts no QA routes', async () => {
    const { fetcher } = answering(new Response('not found', { status: 404 }));
    expect(await webSession(ORIGIN, 'reader', fetcher)).toBeUndefined();
  });

  it('throws qa.ssr.session with the status when the sign-in fails', async () => {
    const { fetcher } = answering(new Response('seed the world', { status: 409 }));
    await expect(webSession(ORIGIN, 'reader', fetcher)).rejects.toMatchObject({ code: 'qa.ssr.session', context: { persona: 'reader', status: 409 } });
  });
});

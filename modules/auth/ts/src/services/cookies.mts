// The cookies of `auth`. Each one is a `__Host-` cookie: `Secure`, `Path=/` and no `Domain`, so a
// sibling host cannot set one with the same name.

export interface CookieOptions {
  /** Seconds. 0 clears the cookie. */
  maxAge: number;
  /** Default true. */
  httpOnly?: boolean;
  /** Default `Lax`. */
  sameSite?: 'Lax' | 'Strict' | 'None';
}

/** The value of cookie `name` in the request, or undefined. The first one wins. */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get('cookie');
  if (header === null) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value === '' ? undefined : value;
    }
  }
  return undefined;
}

/** A `Set-Cookie` value. */
export function setCookie(name: string, value: string, opts: CookieOptions): string {
  const parts = [`${name}=${value}`, 'Path=/', 'Secure', `SameSite=${opts.sameSite ?? 'Lax'}`, `Max-Age=${Math.max(0, Math.round(opts.maxAge))}`];
  if (opts.httpOnly ?? true) parts.splice(2, 0, 'HttpOnly');
  return parts.join('; ');
}

/** A `Set-Cookie` value that removes cookie `name`. */
export function clearCookie(name: string): string {
  return setCookie(name, '', { maxAge: 0 });
}

/** A copy of `res` with more `Set-Cookie` headers. */
export function withCookies(res: Response, cookies: ReadonlyArray<string | undefined>): Response {
  const set = cookies.filter((c): c is string => c !== undefined);
  if (set.length === 0) return res;
  const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
  for (const c of set) copy.headers.append('set-cookie', c);
  return copy;
}

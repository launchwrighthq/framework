// The auth client and the reader of the app. `createClientFetch` sends the session cookie and the
// CSRF header of `http`. The prefix is config `auth.routes.prefix` of the project.
import { type AuthClient, createAuthClient } from '@launchwrighthq/auth/ui/solid';
import { createClientFetch, type RawApi } from '@launchwrighthq/client';

export const authClient: AuthClient = createAuthClient({ fetch: createClientFetch(), prefix: '/account/auth' });

/** The reader of `GET /me`. */
export interface Me {
  displayName: string | null;
}

/** The reader, or undefined when nobody is signed in (401). Throws on any other failure. */
export async function readMe(api: RawApi): Promise<Me | undefined> {
  const res = await api.fetch('/me');
  if (res.status === 401) return undefined;
  if (!res.ok) throw Object.assign(new Error(`GET /me answered ${res.status}`), { status: res.status });
  return (await res.json()) as Me;
}

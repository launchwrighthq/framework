/** @jsxImportSource solid-js */
import { createClientFetch, type RawApi } from '@launchwrighthq/client';
import { loader, type PageProps, SessionGate } from '@launchwrighthq/client/solid';
import { createResource, Show } from 'solid-js';
import { watchedFetch } from '../release.mts';
import { useHostBack } from '../components/host-back.tsx';

/** The reader of `GET /me`. */
interface Me {
  displayName: string | null;
}

/** Both name lines take one fixed height, so the Mini App page does not move when the name comes. */
const LINE = 'display:block;min-height:1.5rem;margin:0';

async function readMe(api: RawApi): Promise<Me> {
  const res = await api.fetch('/me');
  if (!res.ok) throw Object.assign(new Error(`GET /me answered ${res.status}`), { status: res.status });
  return (await res.json()) as Me;
}

/**
 * The reader of `GET /me`. On the server the call stays in the process and carries the reader's
 * cookie. In the Mini App the server never knows the reader, so the name loads after sign-in.
 */
export const load = loader(async ({ api, mini }): Promise<{ me: Me | undefined }> => ({ me: mini ? undefined : await readMe(api as RawApi) }));

/** The name of the Mini App reader, read once the `initData` exchange set the session cookie. */
function MiniName() {
  const fetch = createClientFetch({ fetch: watchedFetch });
  const [me] = createResource(() => readMe({ fetch: (path, init) => fetch(path, init ?? {}) }));
  return (
    <p data-reader style={LINE}>
      {me()?.displayName ?? 'No name'}
    </p>
  );
}

/** The account page: the `account` group (`locales: 'none'`, `auth: 'session'`). */
export default function Profile(props: PageProps<typeof load>) {
  useHostBack();
  return (
    <main>
      <h1>Profile</h1>
      <Show
        when={props.data.me}
        fallback={
          <SessionGate
            pending={
              <p data-reader-pending style={LINE}>
                Signing in
              </p>
            }
          >
            <MiniName />
          </SessionGate>
        }
      >
        {(me) => <p data-reader>{me().displayName ?? 'No name'}</p>}
      </Show>
    </main>
  );
}

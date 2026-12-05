/** @jsxImportSource solid-js */
// The account security page: TOTP setup, recovery codes and sessions. Put it in a
// group with `auth: 'session'`: `g.page('/security', 'auth/security')`.
import { AuthUiError, RecoveryCodes, Sessions, type SessionsView, type TotpEnrollment, TotpSetup } from '@launchwrighthq/auth/ui/solid';
import { loader, type PageProps, SessionGate } from '@launchwrighthq/client/solid';
import { Show } from 'solid-js';
import { authClient, loadAuthClient } from '../../features/auth/index.tsx';

export const namespaces = ['auth'];

interface SecurityData {
  enrollment: TotpEnrollment | undefined;
  enabled: boolean;
  sessions: SessionsView | undefined;
}

/**
 * The TOTP enrollment and the sessions of the reader, so the server renders the screens with their
 * data. The browser enrolled on each visit before, so a server enrollment adds no call. In the Mini
 * App the server never knows the reader: the screens load after the `initData` exchange.
 */
export const load = loader(async (args): Promise<SecurityData> => {
  if (args.mini) return { enrollment: undefined, enabled: false, sessions: undefined };
  const client = loadAuthClient(args);
  const totp = await client.enrollTotp().then(
    (enrollment) => ({ enrollment, enabled: false }),
    (err: unknown) => {
      if (err instanceof AuthUiError && err.code === 'auth.totp.enrolled') return { enrollment: undefined, enabled: true };
      throw err;
    },
  );
  return { ...totp, sessions: await client.sessions() };
});

function Screens(props: PageProps<typeof load>) {
  return (
    <>
      <TotpSetup client={authClient} t={props.t} enrollment={props.data.enrollment} enabled={props.data.enabled} />
      <RecoveryCodes client={authClient} t={props.t} />
      <Sessions client={authClient} t={props.t} sessions={props.data.sessions} />
    </>
  );
}

// `flow-root` keeps the margins of the first screen inside <main>, so <main> stays in place when
// the Mini App screens replace the pending line.
export default function SecurityPage(props: PageProps<typeof load>) {
  return (
    <main style="display:flow-root">
      <Show when={props.data.sessions === undefined} fallback={<Screens {...props} />}>
        <SessionGate pending={<p data-reader-pending>Signing in</p>}>
          <Screens {...props} />
        </SessionGate>
      </Show>
    </main>
  );
}

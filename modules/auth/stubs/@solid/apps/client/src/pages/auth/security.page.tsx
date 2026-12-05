/** @jsxImportSource solid-js */
// The account security page: TOTP setup, recovery codes, devices with
// their sessions, connected accounts and the security activity. Put it in a
// group with `auth: 'session'`: `g.page('/security', 'auth/security')`.
import { ConnectedAccounts, Devices, RecoveryCodes, SecurityActivity, TotpSetup } from '@launchwrighthq/auth/ui/solid';
import type { PageProps } from '@launchwrighthq/client/solid';
import { authClient } from '../../auth/client.mts';

export const namespaces = ['auth'];

export default function SecurityPage(props: PageProps) {
  return (
    <main>
      <TotpSetup client={authClient} t={props.t} />
      <RecoveryCodes client={authClient} t={props.t} />
      <Devices client={authClient} t={props.t} />
      <ConnectedAccounts client={authClient} t={props.t} />
      <SecurityActivity client={authClient} t={props.t} />
    </main>
  );
}

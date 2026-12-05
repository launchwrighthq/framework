/** @jsxImportSource react */
// The TOTP challenge after the first factor. Route: `g.page('/two-factor', 'auth/two-factor')`,
// and config `auth.redirects.secondFactor: '/two-factor'`.
import { TotpChallenge } from '@launchwrighthq/auth/ui/react';
import type { PageProps } from '@launchwrighthq/client/react';
import { authClient } from '../../auth/client.mts';

export const namespaces = ['auth'];

export default function TwoFactorPage(props: PageProps) {
  return (
    <main>
      <TotpChallenge client={authClient} t={props.t} next="/" signInUrl="/sign-in" />
    </main>
  );
}

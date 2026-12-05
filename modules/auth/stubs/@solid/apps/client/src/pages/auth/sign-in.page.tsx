/** @jsxImportSource solid-js */
// The sign-in page: email code or magic link, and the other methods that are on.
// Route: `g.page('/sign-in', 'auth/sign-in')`.
import { SignIn } from '@launchwrighthq/auth/ui/solid';
import type { PageProps } from '@launchwrighthq/client/solid';
import { authClient } from '../../auth/client.mts';

export const namespaces = ['auth'];

export default function SignInPage(props: PageProps) {
  return (
    <main>
      <SignIn client={authClient} t={props.t} />
    </main>
  );
}

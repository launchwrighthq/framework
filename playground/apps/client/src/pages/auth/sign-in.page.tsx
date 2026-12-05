/** @jsxImportSource solid-js */
// The sign-in page: email code or magic link, and the other methods that are on.
// Route: `g.page('/sign-in', 'auth/sign-in')`.
import { SignIn } from '@launchwrighthq/auth/ui/solid';
import { loader, type PageProps } from '@launchwrighthq/client/solid';
import { authClient, loadAuthClient } from '../../features/auth/index.tsx';

export const namespaces = ['auth'];

/** The sign-in methods that are on, so the server renders the email step and not a loading state. */
export const load = loader(async (args) => ({ options: await loadAuthClient(args).options() }));

export default function SignInPage(props: PageProps<typeof load>) {
  return (
    <main>
      <SignIn client={authClient} t={props.t} options={props.data.options} />
    </main>
  );
}

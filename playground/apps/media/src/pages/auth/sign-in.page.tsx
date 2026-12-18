/** @jsxImportSource solid-js */
// The sign-in screen: the email step of the auth module, which loads the sign-in methods itself.
import { SignIn } from '@launchwrighthq/auth/ui/solid';
import { head as defineHead, type PageProps } from '@launchwrighthq/client/solid';
import { authClient } from '../../auth.mts';
import { useHostBack } from '../../components/host-back.tsx';
import { href } from '../../screens.mts';

export const namespaces = ['auth'];

export const head = defineHead(() => ({ title: 'Sign in' }));

export default function SignInScreen(props: PageProps) {
  useHostBack();
  return (
    <main class="media-page media-sign-in">
      <h1 class="media-title">Sign in</h1>
      <p class="media-fine">Keep your library and coins on every device.</p>
      <SignIn client={authClient} t={props.t} onSignedIn={() => window.location.assign(href('profile'))} />
    </main>
  );
}

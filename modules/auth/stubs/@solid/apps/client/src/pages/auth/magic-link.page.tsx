/** @jsxImportSource solid-js */
// The confirm page of a magic link. It replaces the built-in page of the route
// `magic-link.consume`: turn that route off (`auth.routes.disable: ['magic-link.consume']`) and add
// `g.page('/auth/magic-link/:token', 'auth/magic-link')`, so the link in the email opens this page.
import { MagicLinkConfirm } from '@launchwrighthq/auth/ui/solid';
import type { PageProps } from '@launchwrighthq/client/solid';
import { authClient } from '../../auth/client.mts';

export const namespaces = ['auth'];

export default function MagicLinkPage(props: PageProps) {
  return (
    <main>
      <MagicLinkConfirm client={authClient} t={props.t} token={props.params.token ?? ''} signInUrl="/sign-in" />
    </main>
  );
}

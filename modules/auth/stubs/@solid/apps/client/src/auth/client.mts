// The auth client of the sign-in pages. `createClientFetch` sends the session cookie and the CSRF
// header of `http`. Set `prefix` when the project moves the auth routes (`auth.routes.prefix`).
import { createClientFetch } from '@launchwrighthq/client';
import { createAuthClient } from '@launchwrighthq/auth/ui/solid';

export const authClient = createAuthClient({ fetch: createClientFetch(), prefix: '/auth' });

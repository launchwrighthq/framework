import type { Handler } from '@launchwrighthq/http';

/**
 * The playground's own `magic-link.request` handler. `launchwright.config.ts` puts it in place of
 * the `auth` handler through `auth.routes.replace`. It answers 202 like the module
 * handler and sends no mail, so a test sees which handler ran.
 */
export const requestMagicLink: Handler = () => new Response(null, { status: 202, headers: { 'x-playground-handler': 'magic-link.request' } });

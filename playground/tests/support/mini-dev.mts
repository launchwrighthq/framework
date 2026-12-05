// The Mini App dev surface of the QA pass. The served Mini App renders on the server from a client
// build; this client-rendered surface keeps the QA persona launch of `devTelegramHost` testable
// with no build. `?qa=<persona>` launches a QA persona.
import { fileURLToPath } from 'node:url';
import { miniAppPreset } from '@launchwrighthq/build';
import { devTelegramHost, miniAppShell } from '@launchwrighthq/client';
import type { UserConfig } from 'vite';
import { browserNodeStubs } from '../../apps/client/vite.node-builtins.ts';

/** The route prefix of the `auth` module (config `auth.routes.prefix`). */
const AUTH_PREFIX = '/account/auth';

/** The Vite root of the surface: `index.html` and `main.mts`. */
export const MINI_DEV_ROOT = fileURLToPath(new URL('./mini-dev/', import.meta.url));

export interface MiniDevOptions {
  /** The QA API. The dev server sends the `auth` routes to it, and the persona launch checks the persona there. */
  qaApi: string;
  /** The token that signs the launch: the fake token of the QA world bot, which the QA API checks. */
  botToken: string;
  /** Load the Telegram SDK from telegram.org. Default true. A QA run on loopback turns it off. */
  telegramSdk?: boolean;
}

/** The Vite config of the Mini App dev surface. */
export function miniDevConfig(opts: MiniDevOptions): UserConfig {
  return miniAppPreset({
    ssr: false,
    overrides: {
      root: MINI_DEV_ROOT,
      plugins: [
        browserNodeStubs(),
        devTelegramHost({ botToken: opts.botToken, qa: { apiOrigin: opts.qaApi, sessionPath: `${AUTH_PREFIX}/telegram/initdata` } }),
        miniAppShell(opts.telegramSdk === false ? { sdk: false } : {}),
      ],
      // `startMiniApp` comes from the index of `@launchwrighthq/client`, which also reaches
      // `@hono/node-server`. That package reads the Node `global` when it loads in the dev server.
      define: { global: 'globalThis' },
      server: { proxy: { [AUTH_PREFIX]: opts.qaApi } },
    },
  });
}

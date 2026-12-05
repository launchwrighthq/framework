// The Vite server of the Lab app: the app source of the package, the React plugin and the module's
// own config, so a project builds nothing for the app. The page gets the session token as
// `<meta name="lab-token">`, and an extension loads through `/lab/@fs/` with the app's React.
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { createServer, type Plugin, searchForWorkspaceRoot, type ViteDevServer } from 'vite';
import { appRoot } from '../app/index.mts';

/** The Vite `base` of the Lab app. */
export const APP_BASE = '/lab/';

/** Puts `<meta name="lab-token" content="<token>">` in the head of the app page. */
export function labTokenPlugin(token: string): Plugin {
  return {
    name: 'launchwright:lab-token',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'lab-token', content: token }, injectTo: 'head' }],
  };
}

/** Starts the app's Vite server in middleware mode. `root` is the project, which holds `lab/`. */
export function createAppServer(root: string, token: string): Promise<ViteDevServer> {
  return createServer({
    configFile: false,
    root: appRoot,
    base: APP_BASE,
    appType: 'spa',
    clearScreen: false,
    cacheDir: join(root, 'node_modules', '.vite', 'lab-app'),
    plugins: [react(), labTokenPlugin(token)],
    resolve: { dedupe: ['react', 'react-dom'] },
    server: { middlewareMode: true, ws: false, fs: { allow: [searchForWorkspaceRoot(appRoot), root] } },
  });
}

/** The page SDK of `/lab/sdk.js`: `app/services/sdk.mts` as the app's Vite server serves it. */
export async function sdkSource(vite: ViteDevServer): Promise<string> {
  const result = await vite.transformRequest('/sdk.mts');
  if (result === null) throw new LaunchwrightError('lab.server.sdk', `The Lab app has no sdk.mts in ${appRoot}.`);
  return result.code;
}

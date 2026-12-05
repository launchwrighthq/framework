import { type App, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Hono } from 'hono';

// Process memory only: each process builds its own Hono app from its own App.
const served = new WeakMap<Hono, App>();
const built = new WeakMap<App, Hono>();

/** Records the app that `buildHonoApp` built `hono` from, so every entry can read its role. */
export function bindServedApp(hono: Hono, app: App): void {
  served.set(hono, app);
  built.set(app, hono);
}

/**
 * A fetch that answers through the Hono app that `buildHonoApp` built from `app`, in this process
 * and with no socket. The page renderer gives it to a `load` on the server. The returned function
 * looks the Hono app up on each call, so it may be made before `buildHonoApp` runs. A call before
 * then throws `http.inprocess.unbuilt`.
 */
export function inProcessFetch(app: App): (req: Request) => Promise<Response> {
  return async (req) => {
    const hono = built.get(app);
    if (hono === undefined) {
      throw new LaunchwrightError('http.inprocess.unbuilt', `No Hono app is built from this app, so ${req.method} ${new URL(req.url).pathname} has no in-process answer. Call buildHonoApp(app, tables) first.`, {
        context: { method: req.method },
      });
    }
    return hono.request(req);
  };
}

/** The app that `buildHonoApp` built `hono` from, or undefined for any other Hono app. */
export function servedApp(hono: Hono): App | undefined {
  return served.get(hono);
}

/**
 * Throws `http.serve.role` when the app of `hono` (or `app`, when given) does not run `web`
 * (config `kernel.role` `worker`). A Hono app that `buildHonoApp` did not build has no app to read.
 */
export function requireWebRole(hono: Hono, app: App | undefined = served.get(hono)): void {
  if (app === undefined || app.runs('web')) return;
  throw new LaunchwrightError(
    'http.serve.role',
    `This process has kernel.role "${app.role}" and serves no HTTP. Start the server only where app.runs('web') is true, or set kernel.role to "web" or "all".`,
    { context: { key: 'kernel.role', role: app.role } },
  );
}

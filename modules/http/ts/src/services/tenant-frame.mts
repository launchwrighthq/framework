// The ambient tenant of a request: the frame of `db` that each request opens, and the streams that keep it.
import type { App } from '@launchwrighthq/kernel';
import { dbPeer, type HttpDbPeer } from './peers.mts';

/** The name of the `DB` token. `http` does not depend on `db`, so it finds the binding by name. */
const DB_NAME = 'db';

/** Runs one request in a new tenant frame of the app. */
export type TenantFrame = <T>(fn: () => Promise<T>) => Promise<T>;

/**
 * The tenant frame of the requests of `app`, or undefined when the app binds no database. The first
 * request loads the peer `db`. Without that package the request runs with no frame, and `bindTenant`
 * then throws.
 */
export function tenantFrame(app: App): TenantFrame | undefined {
  if (!app.bindings().some(({ token: name }) => name === DB_NAME)) return undefined;
  let peer: Promise<HttpDbPeer | undefined> | undefined;
  return async (fn) => {
    const db = await (peer ??= dbPeer());
    return db === undefined ? fn() : db.runInAppFrame(app, fn);
  };
}

/**
 * The response with a body that reads its source in the async context of this call. The server reads
 * a body after the handler returned, outside the request, so a stream that queries as it goes would
 * lose the tenant and the trace. `node:async_hooks` loads at run time, because an edge bundle cannot
 * import it. A runtime without it gives `res` back. The result takes the parts of `res`, not `res` as
 * the init: a server that keeps the init would send the source body, which this call already reads.
 */
export function keepRequestContext(res: Response): Response {
  const load = (globalThis as { process?: NodeJS.Process }).process?.getBuiltinModule;
  const hooks = typeof load === 'function' ? load('node:async_hooks') : undefined;
  if (res.body === null || hooks === undefined) return res;
  const inRequest = hooks.AsyncLocalStorage.snapshot();
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) =>
        inRequest(async () => {
          const { done, value } = await reader.read();
          if (done) controller.close();
          else controller.enqueue(value);
        }),
      cancel: (reason) => inRequest(() => reader.cancel(reason)),
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

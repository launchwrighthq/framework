import { handle as lambdaHandle } from '@hono/aws-lambda';
import type { ServerType } from '@hono/node-server';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Hono } from 'hono';
import { type NodeServeOptions, runCluster, serveNode } from './node-server.mts';
import { requireWebRole } from './serve-role.mts';

/** The default export of a Cloudflare Worker. */
export interface WorkersHandler {
  fetch(req: Request, env?: Record<string, unknown>, ctx?: unknown): Promise<Response>;
}

/** The AWS Lambda handler for API Gateway (v1 and v2), ALB and VPC Lattice events. */
export type LambdaHandler = ReturnType<typeof lambdaHandle>;

/** The parts of a Fastly Compute fetch event that the entry reads. */
interface FastlyFetchEvent {
  readonly request: Request;
  readonly client?: { readonly address?: string };
  readonly server?: unknown;
  respondWith(res: Response | Promise<Response>): void;
}

type AddEventListener = (type: 'fetch', fn: (evt: FastlyFetchEvent) => void) => void;
type BunnyServe = (fn: (req: Request) => Promise<Response>) => unknown;

function runtimeError(runtime: string, missing: string): LaunchwrightError {
  return new LaunchwrightError('http.entry.runtime', `entries.${runtime}() needs ${missing}. Run it on ${runtime}.`, { context: { runtime } });
}

/**
 * The entry of each runtime. The Hono app from `buildHonoApp` runs unchanged on each;
 * only the entry changes. Each entry gives the peer address to `clientIp` where the runtime has it.
 */
export const entries = {
  /**
   * Node: an HTTP server on `port`, through `@hono/node-server`. With `opts.app`, the app lifecycle
   * drains it, and SIGTERM or SIGINT runs `app.stop()` (see `serveNode`).
   */
  node(hono: Hono, port: number, opts: NodeServeOptions = {}): ServerType {
    return serveNode(hono, port, opts).server;
  },

  /** Node cluster: forks one worker per CPU of the cgroup limit, and each worker runs `start` (see `runCluster`). */
  cluster: runCluster,

  /** Cloudflare Workers: `export default entries.workers(app)`. The peer address is `CF-Connecting-IP`, which Cloudflare sets. */
  workers(hono: Hono): WorkersHandler {
    requireWebRole(hono);
    return {
      fetch: async (req, env = {}, ctx) => {
        const addr = req.headers.get('cf-connecting-ip');
        return hono.fetch(req, { ...env, ...(addr !== null ? { lwRemoteAddr: addr } : {}) }, ctx as never);
      },
    };
  },

  /**
   * Fastly Compute: registers the fetch listener. It gives `env.clientInfo` and `env.serverInfo`
   * as `@fastly/hono-fastly-compute` does, without its `fastly:*` imports, so this package still loads on Node.
   */
  fastly(hono: Hono): void {
    requireWebRole(hono);
    const add = (globalThis as { addEventListener?: AddEventListener }).addEventListener;
    if (typeof add !== 'function') throw runtimeError('fastly', 'the global addEventListener');
    add('fetch', (evt) => {
      const addr = evt.client?.address;
      const env = { clientInfo: evt.client, serverInfo: evt.server, ...(addr !== undefined ? { lwRemoteAddr: addr } : {}) };
      evt.respondWith(hono.fetch(evt.request, env, evt as never));
    });
  },

  /** AWS Lambda: `export const handler = entries.lambda(app)`, through `@hono/aws-lambda`. */
  lambda(hono: Hono): LambdaHandler {
    requireWebRole(hono);
    return lambdaHandle(hono);
  },

  /** Bunny Edge Scripting: calls `Bunny.v1.serve` with the app. Bunny has only a community adapter, so this entry is own code. */
  bunny(hono: Hono): void {
    requireWebRole(hono);
    const serveFn = (globalThis as { Bunny?: { v1?: { serve?: BunnyServe } } }).Bunny?.v1?.serve;
    if (typeof serveFn !== 'function') throw runtimeError('bunny', 'the global Bunny.v1.serve');
    serveFn(async (req) => hono.fetch(req));
  },
};

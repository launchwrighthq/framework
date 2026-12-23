import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import { getRequestListener, serve, type ServerType } from '@hono/node-server';
import { type App, type Clock, errorCode, LaunchwrightError, type Stamp, stopOnSignals, systemClock } from '@launchwrighthq/kernel';
import type { Hono } from 'hono';
import { type HttpConfig, httpConfig } from '../config.mts';
import { NODE_MIDDLEWARE, NODE_SERVER_HOOKS, type NodeMiddleware } from '../tokens.mts';
import { requireWebRole, servedApp } from './serve-role.mts';
import { readSizing, type Sizing } from './sizing.mts';

/** The socket timeouts of the Node server when neither the options nor config `http.server` set them. */
export const SERVER_TIMEOUTS = { keepAliveTimeoutMs: 65_000, headersTimeoutMs: 66_000 } as const;

export interface NodeServeOptions {
  hostname?: string;
  /**
   * How long an idle keep-alive connection stays open. Default: config
   * `http.server.keepAliveTimeoutMs` of `app`, else 65000. Keep it above the idle time of the
   * proxy in front (an AWS ALB idles 60 s), or the proxy reuses a socket that Node just closed.
   */
  keepAliveTimeoutMs?: number;
  /** How long Node waits for the request headers. Default: config `http.server.headersTimeoutMs`, else 66000. */
  headersTimeoutMs?: number;
  /**
   * `true` lets `@hono/node-server` replace `global.Request` and `global.Response` with its own
   * faster classes, which lack newer methods such as `Response.prototype.bytes`. `false` keeps the
   * platform classes. Default: config `http.server.overrideGlobalObjects` of `app`, else true.
   */
  overrideGlobalObjects?: boolean;
  /**
   * The app whose lifecycle drains the server. During the lame-duck window each response gets
   * `Connection: close`. The drain hook then stops accepting, waits for the requests in flight,
   * and closes every connection at the drain deadline.
   */
  app?: App;
  /** With `app`: `stopOnSignals(app)` on SIGTERM and SIGINT. Default: true. */
  signals?: boolean;
  /**
   * Answers a request that the Node adapter refuses before Hono runs, such as a path with a
   * backslash (a `RequestError`), and an error that the Hono app throws. Return the `Response` to
   * send. Without it, the adapter answers an empty 400 for a refused request and an empty 500.
   */
  errorHandler?: NodeErrorHandler;
}

/** The hook of `NodeServeOptions.errorHandler`. Returning nothing leaves the answer to the handler itself. */
export type NodeErrorHandler = (err: unknown) => void | Response | Promise<void | Response>;

/** A Node HTTP server with a count of the requests in flight. */
export interface NodeServer {
  readonly server: ServerType;
  inFlight(): number;
}

/**
 * Serves `hono` on Node. With `opts.app`, the app lifecycle drains the server. When
 * it listens, the app (`opts.app`, else the app of `buildHonoApp`) logs one line `app.start` with
 * `version`, `release` and `port`. The `NODE_MIDDLEWARE` list of that app runs before Hono on
 * each request, and each `NODE_SERVER_HOOKS` function of that app gets the server. Throws
 * `http.serve.role` before it listens when the app of `hono` or `opts.app` does not run `web`
 * (config `kernel.role` `worker`).
 */
export function serveNode(hono: Hono, port: number, opts: NodeServeOptions = {}): NodeServer {
  requireWebRole(hono, opts.app);
  const app = opts.app;
  const stamped = app ?? servedApp(hono);
  const before = stamped?.has(NODE_MIDDLEWARE) ? stamped.get(NODE_MIDDLEWARE) : [];
  const cfg = serverConfig(app);
  const overrideGlobalObjects = opts.overrideGlobalObjects ?? cfg.overrideGlobalObjects;
  const server = serve({ fetch: hono.fetch, port, overrideGlobalObjects, ...(opts.hostname !== undefined ? { hostname: opts.hostname } : {}) }, (info) => {
    if (stamped !== undefined) logStart(stamped, info.port);
  });
  // The adapter ignores `errorHandler` in `serve()`, so its own listener is swapped for one that takes it.
  if (opts.errorHandler !== undefined) {
    const listener = getRequestListener(hono.fetch, { overrideGlobalObjects, errorHandler: opts.errorHandler, ...(opts.hostname !== undefined ? { hostname: opts.hostname } : {}) });
    (server as Server).removeAllListeners('request');
    (server as Server).on('request', listener);
  }
  // No request arrives before this synchronous code ends, so the order holds from the first request.
  if (before.length > 0) putNodeMiddlewareFirst(server as Server, before, stamped?.log);
  for (const hook of stamped?.has(NODE_SERVER_HOOKS) ? stamped.get(NODE_SERVER_HOOKS) : []) hook(server as Server);
  let inFlight = 0;
  let closing = false;
  (server as Server).keepAliveTimeout = opts.keepAliveTimeoutMs ?? cfg.keepAliveTimeoutMs;
  (server as Server).headersTimeout = opts.headersTimeoutMs ?? cfg.headersTimeoutMs;
  (server as Server).prependListener('request', (_req: IncomingMessage, res: ServerResponse) => {
    inFlight += 1;
    if (app?.lifecycle.draining) res.setHeader('connection', 'close');
    res.once('close', () => {
      inFlight -= 1;
      // A keep-alive connection that turns idle after the drain start closes, so `server.close` can end.
      if (closing) setImmediate(() => (server as Server).closeIdleConnections());
    });
  });
  if (app !== undefined) {
    const log = app.log.child({ module: 'http' });
    app.lifecycle.onDrain(`http.node:${port}`, ({ signal }) => {
      closing = true;
      return drainServer(server as Server, signal, () => inFlight, log);
    });
    if (opts.signals ?? true) stopOnSignals(app);
  }
  return { server, inFlight: () => inFlight };
}

/**
 * Moves the request listeners of `server` (the Hono listener) behind `list`, connect style. It
 * imports nothing from `node:http`, so the edge bundle that holds this file needs no shim of it.
 */
function putNodeMiddlewareFirst(server: Server, list: readonly NodeMiddleware[], log: App['log'] | undefined): void {
  const listeners = server.listeners('request') as RequestListener[];
  server.removeAllListeners('request');
  const passOn = (req: IncomingMessage, res: ServerResponse): void => {
    for (const l of listeners) l.call(server, req, res);
  };
  server.on('request', (req: IncomingMessage, res: ServerResponse) =>
    runNodeMiddleware(list, req, res, () => passOn(req, res), (err) => {
      log?.error('http.node_middleware.failed', { path: 'unmatched', error: errorCode(err) });
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'http.node_middleware.failed', message: 'Internal error' } }));
    }),
  );
}

/**
 * Runs the Node middleware in order. A middleware that calls `next()` passes the request on, and
 * after the last one `last` runs. `next(err)` or a throw stops the chain with `fail(err)`.
 */
export function runNodeMiddleware(list: readonly NodeMiddleware[], req: IncomingMessage, res: ServerResponse, last: () => void, fail: (err: unknown) => void): void {
  const step = (i: number): void => {
    const mw = list[i];
    if (mw === undefined) {
      last();
      return;
    }
    let called = false;
    const next = (err?: unknown): void => {
      if (called) return;
      called = true;
      if (err !== undefined) fail(err);
      else step(i + 1);
    };
    try {
      mw(req, res, next);
    } catch (err) {
      // A throw after next() comes from a later step, which handles its own errors.
      if (called) throw err;
      next(err);
    }
  };
  step(0);
}

/** The line `app.start` with the version and release id of section `stamp` and the port that the server listens on. */
function logStart(app: App, port: number): void {
  const { version, release } = app.config.section<Stamp>('stamp');
  app.log.info('app.start', { version, release, port });
}

/** Config `http.server` of the app. Without an app or without section `http`: `SERVER_TIMEOUTS` and the global classes of `@hono/node-server`. */
function serverConfig(app: App | undefined): HttpConfig['server'] {
  const defaults: HttpConfig['server'] = { ...SERVER_TIMEOUTS, overrideGlobalObjects: true };
  if (app === undefined) return defaults;
  try {
    return httpConfig.parse(app.config.section('http')).server;
  } catch (err) {
    if (!(err instanceof LaunchwrightError && err.code === 'kernel.config.missing')) throw err;
    return defaults;
  }
}

/** Stops accepting, closes idle keep-alive connections, and waits until the open requests end. At `signal`, it closes every connection. */
function drainServer(server: Server, signal: AbortSignal, inFlight: () => number, log: App['log']): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      log.warn('http.drain.forced', { inFlight: inFlight() });
      server.closeAllConnections();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    log.info('http.drain.start', { inFlight: inFlight() });
    server.close((err) => {
      signal.removeEventListener('abort', onAbort);
      if (err !== undefined && (err as { code?: string }).code !== 'ERR_SERVER_NOT_RUNNING') {
        reject(new LaunchwrightError('http.drain', 'The HTTP server failed to close.', { cause: err }));
        return;
      }
      resolve();
    });
    server.closeIdleConnections();
  });
}

/** The part of `node:cluster` that `runCluster` uses. Tests pass a fake. */
export interface ClusterLike {
  readonly isPrimary: boolean;
  setupPrimary(settings: { execArgv?: string[] }): void;
  fork(): { process: { pid?: number | undefined }; kill(signal?: string): void };
  on(event: 'exit', fn: (worker: { process: { pid?: number | undefined } }, code: number | null, signal: string | null) => void): unknown;
  /** A worker listens on its port: it booted and serves. */
  on(event: 'listening', fn: (worker: { process: { pid?: number | undefined } }) => void): unknown;
}

export interface ClusterOptions {
  /** Default: `sizing.workers`. */
  workers?: number;
  /** Default: `readSizing()`. */
  sizing?: Sizing;
  /** Default: `node:cluster`. */
  cluster?: ClusterLike;
  /** The `execArgv` of this process. Default: `process.execArgv`. */
  execArgv?: readonly string[];
  /** Signals that the primary sends on to every worker. Default: SIGTERM and SIGINT. */
  signals?: { on(signal: string, fn: () => void): unknown };
  log?: App['log'];
  /** The time source of the restart backoff and of the failure window. Default: `systemClock`. */
  clock?: Clock;
  /** Ends the primary after a crash loop. Default: `process.exit`. */
  exit?: (code: number) => void;
  /**
   * The primary gives up after this many boot failures inside `failureWindowMs`. A boot failure is
   * the exit of a worker that never listened. A worker that exits after it listened never counts. Default: 5.
   */
  maxFailures?: number;
  /** Default: 60000. */
  failureWindowMs?: number;
  /** The wait before a restart. It doubles with each recent exit, up to `maxRestartDelayMs`. Default: 1000. */
  restartDelayMs?: number;
  /** Default: 30000. */
  maxRestartDelayMs?: number;
}

/** The restart rules of `runCluster`. */
export interface RestartRules {
  maxFailures: number;
  failureWindowMs: number;
  restartDelayMs: number;
  maxRestartDelayMs: number;
}

/**
 * What the primary does after a worker exit at `now`. `bootFailures` holds the times of the exits
 * of workers that never listened, and `exits` the times of all exits, this one included in each
 * list where it belongs. With `maxFailures` boot failures inside the window it gives up. Else it
 * restarts after `restartDelayMs * 2^(recent exits - 1)`, at most `maxRestartDelayMs`. A crash
 * after a worker listened only slows the restarts, so a request that crashes a worker cannot stop
 * the cluster.
 */
export function restartVerdict(
  bootFailures: readonly number[],
  exits: readonly number[],
  now: number,
  rules: RestartRules,
): { action: 'restart'; delayMs: number } | { action: 'give-up' } {
  const inWindow = (t: number): boolean => now - t < rules.failureWindowMs;
  if (bootFailures.filter(inWindow).length >= rules.maxFailures) return { action: 'give-up' };
  const recent = exits.filter(inWindow).length;
  return { action: 'restart', delayMs: Math.min(rules.maxRestartDelayMs, rules.restartDelayMs * 2 ** Math.max(0, recent - 1)) };
}

/**
 * Node cluster sized from the cgroup limits. The primary forks `workers` processes,
 * each with `--max-old-space-size` of `sizing.heapMb` unless `execArgv` sets one. It restarts a
 * worker that exits after a backoff that doubles with each recent exit. After `maxFailures` boot
 * failures (exits of workers that never listened) inside `failureWindowMs`, it logs
 * `http.cluster.crash_loop`, stops every worker and exits with code 1, so the deploy fails. A
 * worker that exits after it listened always restarts. It sends SIGTERM and SIGINT on to every
 * worker. A worker runs `start`. Returns the number of workers in the primary, and 0 in a worker.
 */
export async function runCluster(start: () => void | Promise<void>, opts: ClusterOptions = {}): Promise<number> {
  const cluster = opts.cluster ?? ((await import('node:cluster')).default as unknown as ClusterLike);
  if (!cluster.isPrimary) {
    await start();
    return 0;
  }
  const sizing = opts.sizing ?? readSizing();
  const workers = opts.workers ?? sizing.workers;
  const clock = opts.clock ?? systemClock;
  const exit = opts.exit ?? ((code: number) => process.exit(code));
  const rules: RestartRules = {
    maxFailures: opts.maxFailures ?? 5,
    failureWindowMs: opts.failureWindowMs ?? 60_000,
    restartDelayMs: opts.restartDelayMs ?? 1_000,
    maxRestartDelayMs: opts.maxRestartDelayMs ?? 30_000,
  };
  const execArgv = [...(opts.execArgv ?? process.execArgv)];
  if (sizing.heapMb !== undefined && !execArgv.some((a) => a.startsWith('--max-old-space-size'))) execArgv.push(`--max-old-space-size=${sizing.heapMb}`);
  cluster.setupPrimary({ execArgv });
  const live = new Set<ReturnType<ClusterLike['fork']>>();
  const exits: number[] = [];
  const bootFailures: number[] = [];
  const ready = new Set<number | undefined>();
  let stopping = false;
  let gaveUp = false;
  // No timeout: a worker serves requests until the primary stops it; the drain limits the stop.
  const fork = (): void => void live.add(cluster.fork());
  const signalAll = (sig: string): void => {
    for (const w of live) w.kill(sig);
  };
  const trim = (list: number[], now: number): void => {
    while (list.length > 0 && now - list[0]! >= rules.failureWindowMs) list.shift();
  };
  cluster.on('listening', (worker) => void ready.add(worker.process.pid));
  cluster.on('exit', (worker, code, signal) => {
    for (const w of live) if (w.process.pid === worker.process.pid) live.delete(w);
    const served = ready.delete(worker.process.pid);
    if (stopping) {
      if (gaveUp && live.size === 0) exit(1);
      return;
    }
    const now = clock.now();
    exits.push(now);
    trim(exits, now);
    if (!served) bootFailures.push(now);
    trim(bootFailures, now);
    const verdict = restartVerdict(bootFailures, exits, now, rules);
    if (verdict.action === 'give-up') {
      opts.log?.error('http.cluster.crash_loop', { bootFailures: bootFailures.length, windowMs: rules.failureWindowMs, pid: worker.process.pid, code, signal });
      stopping = true;
      gaveUp = true;
      signalAll('SIGTERM');
      if (live.size === 0) exit(1);
      return;
    }
    opts.log?.warn('http.cluster.worker.exit', { pid: worker.process.pid, code, signal, served, restartInMs: verdict.delayMs });
    void clock.sleep(verdict.delayMs).then(() => {
      if (!stopping) fork();
    });
  });
  const source = opts.signals ?? process;
  for (const sig of ['SIGTERM', 'SIGINT']) {
    source.on(sig, () => {
      stopping = true;
      signalAll(sig);
    });
  }
  for (let i = 0; i < workers; i += 1) fork();
  opts.log?.info('http.cluster.start', { workers, cpus: sizing.cpus, memoryBytes: sizing.memoryBytes, heapMb: sizing.heapMb, source: sizing.source });
  return workers;
}

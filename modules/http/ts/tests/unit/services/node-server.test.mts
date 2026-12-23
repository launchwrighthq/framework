import { EventEmitter } from 'node:events';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, provider, token } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHonoApp, type ClusterLike, httpProvider, NODE_MIDDLEWARE, NODE_SERVER_HOOKS, type NodeMiddleware, readSizing, routes, runCluster, SERVER_TIMEOUTS, serveNode } from '../../../src/index.mts';
import { fixedSizingProvider } from '../../../src/testing/index.mts';
import { bootApp, memoryLogger, STAMP } from '../../support/boot.mts';

/** The platform classes, read before a server of this file starts. */
const PLATFORM = { Request: globalThis.Request, Response: globalThis.Response };

/** A GET on 127.0.0.1 with a fresh connection. Resolves with the status and the Connection header. */
function get(port: number, path: string): Promise<{ status: number; connection: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

const listening = (server: { address(): unknown; once(e: string, f: () => void): unknown; listening?: boolean }): Promise<number> =>
  new Promise((resolve) => {
    const port = (): number => (server.address() as AddressInfo).port;
    if (server.listening === true) resolve(port());
    else server.once('listening', () => resolve(port()));
  });

describe('serveNode role', () => {
  it('refuses to listen in a process whose kernel role is worker', async () => {
    const app = await bootApp({ kernel: { role: 'worker' } });
    expect(() => serveNode(buildHonoApp(app, []), 0, { app, signals: false, hostname: '127.0.0.1' })).toThrow(expect.objectContaining({ code: 'http.serve.role' }));
    await app.shutdown();
  });
});

describe('serveNode drain', () => {
  it('fails health in the lame-duck window, stops accepting, finishes the open request, then closes', async () => {
    const app = await bootApp({ kernel: { lifecycle: { lameDuckMs: 150, drainMs: 5_000 } } });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const hono = buildHonoApp(app, [routes((r) => r.get('/slow', async () => (await held, 'slow done')))]);
    const node = serveNode(hono, 0, { app, signals: false, hostname: '127.0.0.1' });
    const port = await listening(node.server);

    const slow = get(port, '/slow');
    await vi.waitFor(() => expect(node.inFlight()).toBe(1));

    const stopping = app.stop();
    const duck = await get(port, '/health');
    expect(duck.status).toBe(503);
    expect(duck.connection).toBe('close');

    // After the lame-duck window of 150 ms the server stops accepting.
    await vi.waitFor(() => expect(get(port, '/health')).rejects.toMatchObject({ code: 'ECONNREFUSED' }), { timeout: 5_000, interval: 25 });

    release();
    expect(await slow).toMatchObject({ status: 200, body: 'slow done' });
    await stopping;
    expect(app.lifecycle.state).toBe('stopped');
    expect(node.inFlight()).toBe(0);
  });

  it('closes a request that is still open at the drain deadline', async () => {
    const { lines, logger } = memoryLogger();
    const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: { kernel: { lifecycle: { lameDuckMs: 0, drainMs: 100 } } }, logger });
    await app.boot();
    // The handler hangs past the drain deadline. The test ends it after the checks, so the route
    // timeout of the handler ends too.
    let end!: (text: string) => void;
    const hono = buildHonoApp(app, [routes((r) => r.get('/hang', () => new Promise<string>((resolve) => (end = resolve))))]);
    const node = serveNode(hono, 0, { app, signals: false, hostname: '127.0.0.1' });
    const port = await listening(node.server);
    const hang = get(port, '/hang');
    await vi.waitFor(() => expect(node.inFlight()).toBe(1));
    const started = Date.now();
    await app.stop();
    expect(Date.now() - started).toBeLessThan(2_000);
    await expect(hang).rejects.toMatchObject({ code: 'ECONNRESET' });
    expect(lines.find((l) => l.msg === 'http.drain.forced')).toMatchObject({ inFlight: 1 });
    end('late');
  });
});

describe('runCluster', () => {
  type Listener = (w: { process: { pid?: number } }, code?: number | null, signal?: string | null) => void;
  function fakeCluster(
    isPrimary: boolean,
  ): ClusterLike & { forks: number; execArgv: string[] | undefined; exit: (pid: number) => void; listen: (pid: number) => void; killed: string[] } {
    const listeners: Record<string, Listener[]> = { exit: [], listening: [] };
    const c = {
      isPrimary,
      forks: 0,
      killed: [] as string[],
      execArgv: undefined as string[] | undefined,
      setupPrimary: (s: { execArgv?: string[] }) => void (c.execArgv = s.execArgv),
      fork: () => {
        c.forks += 1;
        const pid = c.forks;
        return { process: { pid }, kill: (sig?: string) => void c.killed.push(`${pid}:${sig}`) };
      },
      on: ((event: 'exit' | 'listening', fn: Listener) => void listeners[event]!.push(fn)) as ClusterLike['on'],
      exit: (pid: number) => {
        for (const fn of listeners.exit!) fn({ process: { pid } }, 1, null);
      },
      listen: (pid: number) => {
        for (const fn of listeners.listening!) fn({ process: { pid } });
      },
    };
    return c;
  }

  const sizing = readSizing({ read: (p) => ({ '/sys/fs/cgroup/cgroup.controllers': '', '/sys/fs/cgroup/cpu.max': '300000 100000', '/sys/fs/cgroup/memory.max': String(3 * 1024 ** 3) })[p], hostCpus: () => 8, hostMemory: () => 16 * 1024 ** 3 });

  it('forks one worker per CPU of the cgroup with a heap limit, restarts a dead worker, and passes SIGTERM on', async () => {
    const cluster = fakeCluster(true);
    const signals = new EventEmitter();
    const clock = fakeClock();
    const workers = await runCluster(() => undefined, { cluster, sizing, signals, clock, execArgv: ['--enable-source-maps'], restartDelayMs: 1_000 });
    expect(workers).toBe(3);
    expect(cluster.forks).toBe(3);
    expect(cluster.execArgv).toEqual(['--enable-source-maps', '--max-old-space-size=768']);
    cluster.exit(2);
    await clock.advance(1_000);
    expect(cluster.forks).toBe(4);
    signals.emit('SIGTERM');
    expect(cluster.killed.sort()).toEqual(['1:SIGTERM', '3:SIGTERM', '4:SIGTERM']);
    cluster.exit(1);
    expect(cluster.forks).toBe(4);
  });

  it('waits longer before each restart while workers keep failing', async () => {
    const cluster = fakeCluster(true);
    const clock = fakeClock();
    await runCluster(() => undefined, { cluster, sizing, signals: new EventEmitter(), clock, workers: 1, restartDelayMs: 1_000, exit: () => undefined });
    cluster.exit(1);
    await clock.advance(999);
    expect(cluster.forks).toBe(1);
    await clock.advance(1);
    expect(cluster.forks).toBe(2);
    cluster.exit(2);
    await clock.advance(1_999);
    expect(cluster.forks).toBe(2);
    await clock.advance(1);
    expect(cluster.forks).toBe(3);
  });

  it('exits with code 1 after five boot failures inside one minute', async () => {
    const cluster = fakeCluster(true);
    const clock = fakeClock();
    const { lines, logger } = memoryLogger();
    const codes: number[] = [];
    await runCluster(() => undefined, { cluster, sizing, signals: new EventEmitter(), clock, workers: 1, log: logger, exit: (code) => void codes.push(code) });
    for (let pid = 1; pid <= 4; pid += 1) {
      cluster.exit(pid);
      await clock.advance(10_000);
    }
    expect(cluster.forks).toBe(5);
    cluster.exit(5);
    await clock.advance(60_000);
    expect(cluster.forks).toBe(5);
    expect(codes).toEqual([1]);
    expect(lines.find((l) => l.msg === 'http.cluster.crash_loop')).toMatchObject({ bootFailures: 5, windowMs: 60_000 });
  });

  it('keeps restarting workers that crash after they listened', async () => {
    const cluster = fakeCluster(true);
    const clock = fakeClock();
    const codes: number[] = [];
    await runCluster(() => undefined, { cluster, sizing, signals: new EventEmitter(), clock, workers: 1, maxRestartDelayMs: 4_000, exit: (code) => void codes.push(code) });
    for (let pid = 1; pid <= 8; pid += 1) {
      cluster.listen(pid);
      cluster.exit(pid);
      await clock.advance(4_000);
    }
    expect(cluster.forks).toBe(9);
    expect(codes).toEqual([]);
  });

  it('keeps restarting when the failures are spread over more than one minute', async () => {
    const cluster = fakeCluster(true);
    const clock = fakeClock();
    const codes: number[] = [];
    await runCluster(() => undefined, { cluster, sizing, signals: new EventEmitter(), clock, workers: 1, exit: (code) => void codes.push(code) });
    for (let pid = 1; pid <= 8; pid += 1) {
      cluster.exit(pid);
      await clock.advance(20_000);
    }
    expect(cluster.forks).toBe(9);
    expect(codes).toEqual([]);
  });

  it('keeps a heap limit that execArgv sets, and runs start in a worker', async () => {
    const primary = fakeCluster(true);
    await runCluster(() => undefined, { cluster: primary, sizing, signals: new EventEmitter(), execArgv: ['--max-old-space-size=512'], workers: 1 });
    expect(primary.execArgv).toEqual(['--max-old-space-size=512']);
    let started = false;
    expect(await runCluster(() => void (started = true), { cluster: fakeCluster(false) })).toBe(0);
    expect(started).toBe(true);
  });
});

describe('serveNode timeouts', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });

  it('keeps idle sockets open longer than a proxy idle time by default', async () => {
    const app = await bootApp();
    const node = serveNode(buildHonoApp(app, []), 0, { app, signals: false, hostname: '127.0.0.1' });
    servers.push(node.server as Server);
    expect((node.server as Server).keepAliveTimeout).toBe(SERVER_TIMEOUTS.keepAliveTimeoutMs);
    expect((node.server as Server).headersTimeout).toBe(SERVER_TIMEOUTS.headersTimeoutMs);
  });

  it('takes the socket timeouts from config http.server', async () => {
    const server = { keepAliveTimeoutMs: 120_000, headersTimeoutMs: 121_000 };
    const app = await bootApp({ http: { server } });
    const node = serveNode(buildHonoApp(app, []), 0, { app, signals: false, hostname: '127.0.0.1' });
    servers.push(node.server as Server);
    expect((node.server as Server).keepAliveTimeout).toBe(server.keepAliveTimeoutMs);
    expect((node.server as Server).headersTimeout).toBe(server.headersTimeoutMs);
  });

  it('refuses a headers timeout at or below the keep-alive timeout', async () => {
    await expect(bootApp({ http: { server: { keepAliveTimeoutMs: 70_000, headersTimeoutMs: 70_000 } } })).rejects.toMatchObject({
      message: expect.stringContaining('http.server.headersTimeoutMs'),
    });
  });
});

describe('serveNode global objects', () => {
  const servers: Server[] = [];
  const restore = (): void => {
    Object.defineProperty(globalThis, 'Request', { value: PLATFORM.Request });
    Object.defineProperty(globalThis, 'Response', { value: PLATFORM.Response });
  };
  beforeEach(restore);
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
    restore();
  });
  const start = async (config: Record<string, unknown>, opts: { overrideGlobalObjects?: boolean }): Promise<void> => {
    const app = await bootApp(config);
    const node = serveNode(buildHonoApp(app, []), 0, { app, signals: false, hostname: '127.0.0.1', ...opts });
    servers.push(node.server as Server);
    await listening(node.server);
  };
  const bytes = new Uint8Array([1, 2, 3]);
  // The DOM types of this compiler do not list `bytes` yet.
  const bytesOf = (res: Response): Promise<Uint8Array> => (res as Response & { bytes(): Promise<Uint8Array> }).bytes();

  it('replaces the global Response by default', async () => {
    await start({}, {});
    expect(globalThis.Response).not.toBe(PLATFORM.Response);
  });

  it('keeps the platform Response with the option overrideGlobalObjects false', async () => {
    await start({}, { overrideGlobalObjects: false });
    expect(globalThis.Response).toBe(PLATFORM.Response);
    expect(await bytesOf(new Response(bytes))).toEqual(bytes);
  });

  it('keeps the platform Response with config http.server.overrideGlobalObjects false', async () => {
    await start({ http: { server: { overrideGlobalObjects: false } } }, {});
    expect(globalThis.Response).toBe(PLATFORM.Response);
    expect(await bytesOf(new Response(bytes))).toEqual(bytes);
  });

  it('lets the option win over the config', async () => {
    await start({ http: { server: { overrideGlobalObjects: true } } }, { overrideGlobalObjects: false });
    expect(globalThis.Response).toBe(PLATFORM.Response);
    expect(await bytesOf(new Response(bytes))).toEqual(bytes);
    await start({ http: { server: { overrideGlobalObjects: false } } }, { overrideGlobalObjects: true });
    expect(globalThis.Response).not.toBe(PLATFORM.Response);
  });
});

describe('serveNode start line', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });

  it('logs one app.start line with the stamp and the port once it listens', async () => {
    const { lines, logger } = memoryLogger();
    const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: { stamp: STAMP }, logger });
    await app.boot();
    const node = serveNode(buildHonoApp(app, []), 0, { signals: false, hostname: '127.0.0.1' });
    servers.push(node.server as Server);
    const port = await listening(node.server);
    await vi.waitFor(() => expect(lines.filter((l) => l.msg === 'app.start')).toHaveLength(1));
    expect(lines.find((l) => l.msg === 'app.start')).toMatchObject({ level: 'info', version: STAMP.version, release: STAMP.release, port });
  });
});

describe('serveNode node middleware', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });

  async function serveWith(list: NodeMiddleware[], logger = memoryLogger().logger): Promise<number> {
    const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger });
    await app.boot();
    app.instance(NODE_MIDDLEWARE, list);
    const node = serveNode(buildHonoApp(app, [routes((r) => r.get('/hono', () => 'from hono'))]), 0, { app, signals: false, hostname: '127.0.0.1' });
    servers.push(node.server as Server);
    return listening(node.server);
  }

  it('gives each server hook the HTTP server before the first request', async () => {
    const app = await bootApp();
    const seen: Server[] = [];
    app.instance(NODE_SERVER_HOOKS, [(server) => void seen.push(server)]);
    const node = serveNode(buildHonoApp(app, [routes((r) => r.get('/hono', () => 'from hono'))]), 0, { app, signals: false, hostname: '127.0.0.1' });
    servers.push(node.server as Server);
    expect(seen).toEqual([node.server]);
  });

  it('answers from a node middleware before Hono', async () => {
    const port = await serveWith([
      (req, res, next) => {
        if (req.url === '/vite') res.end('from vite');
        else next();
      },
    ]);
    expect((await get(port, '/vite')).body).toBe('from vite');
  });

  it('passes the request to Hono when every middleware calls next', async () => {
    const seen: string[] = [];
    const port = await serveWith([
      (req, _res, next) => {
        seen.push(`a ${req.url}`);
        next();
      },
      (_req, _res, next) => {
        seen.push('b');
        next();
      },
    ]);
    expect(await get(port, '/hono')).toMatchObject({ status: 200, body: 'from hono' });
    expect(seen).toEqual(['a /hono', 'b']);
  });

  it('answers 500 when a middleware passes an error to next', async () => {
    const { lines, logger } = memoryLogger();
    const port = await serveWith([(req, _res, next) => next(new Error(req.url))], logger);
    expect((await get(port, '/private-link?buyer=alice')).status).toBe(500);
    expect(lines).toContainEqual(expect.objectContaining({ msg: 'http.node_middleware.failed', path: 'unmatched', error: 'Error' }));
    expect(JSON.stringify(lines)).not.toMatch(/private-link|alice/);
  });
});

describe('serveNode errorHandler', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });
  const start = async (opts: Partial<Parameters<typeof serveNode>[2]>): Promise<number> => {
    const app = await bootApp();
    const node = serveNode(buildHonoApp(app, []), 0, { app, signals: false, hostname: '127.0.0.1', ...opts });
    servers.push(node.server as Server);
    return listening(node.server);
  };

  it('answers a request that the adapter refuses with the body of the handler', async () => {
    const seen: unknown[] = [];
    const port = await start({
      errorHandler: (err) => {
        seen.push(err);
        return Response.json({ error: 'bad_request' }, { status: 400 });
      },
    });
    const res = await get(port, '/x\\internal/x');
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: 'bad_request' });
    expect(seen).toHaveLength(1);
  });

  it('keeps the empty 400 of the adapter without a handler', async () => {
    const port = await start({});
    const res = await get(port, '/x\\internal/x');
    expect(res.status).toBe(400);
    expect(res.body).toBe('');
  });
});

describe('serveNode with a stream in an app with a database', () => {
  /** `http` opens the tenant frame when a binding has the name of the database token. */
  const database = provider({ name: 'db', register: (app) => void app.instance(token<object>('db'), {}) });

  /** The body of `GET /` on a real socket, whose source sends `chunks` and then ends or fails. */
  async function body(chunks: number, fails: boolean): Promise<string> {
    const app = await bootApp({}, [database]);
    let left = chunks;
    const source = () =>
      new ReadableStream<Uint8Array>({
        pull(c) {
          if (left-- > 0) c.enqueue(new TextEncoder().encode('a'));
          else if (fails) c.error(new Error('the source failed'));
          else c.close();
        },
      });
    const node = serveNode(buildHonoApp(app, [routes((r) => r.get('/', () => new Response(source())))]), 0, { app, signals: false, hostname: '127.0.0.1' });
    try {
      const res = await fetch(`http://127.0.0.1:${await listening(node.server)}/`);
      return await res.text();
    } finally {
      await app.stop();
    }
  }

  it('sends the whole body', async () => {
    expect(await body(3, false)).toBe('aaa');
  });

  it.each([0, 2])('breaks the connection when the source fails after %i chunks', async (chunks) => {
    await expect(body(chunks, true)).rejects.toThrow(TypeError);
  });
});

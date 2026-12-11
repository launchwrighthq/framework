import { EventEmitter } from 'node:events';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { PROBE_INTERVAL_MS, type ServedProcess, type SignalHost, startServer, stopOnSignals } from '../../../src/index.mts';

interface FakeProcess extends ServedProcess {
  stopped: number;
  exit(code: number): void;
}

function fakeProcess(): FakeProcess {
  let resolveExit: (code: number | null) => void = () => undefined;
  const proc: FakeProcess = {
    stopped: 0,
    exited: new Promise((resolve) => {
      resolveExit = resolve;
    }),
    tail: () => 'Error: port in use',
    async stop() {
      proc.stopped += 1;
    },
    exit: (code) => resolveExit(code),
  };
  return proc;
}

const serve = { command: 'pnpm start', ready: 'http://127.0.0.1:4173/health', timeoutMs: 1000 };

describe('startServer', () => {
  it('returns the origin of the ready address once it answers 200', async () => {
    const clock = fakeClock();
    const proc = fakeProcess();
    const statuses = [0, 503, 200];
    const started = startServer(serve, '/app', { start: () => proc, probe: async () => statuses.shift() ?? 0, clock });
    await clock.advance(PROBE_INTERVAL_MS * 2);
    const served = await started;
    expect(served.origin).toBe('http://127.0.0.1:4173');
    await served.stop();
    expect(proc.stopped).toBe(1);
  });

  it('stops the server and throws perf.serve.timeout when the ready address never answers', async () => {
    const clock = fakeClock();
    const proc = fakeProcess();
    const started = startServer(serve, '/app', { start: () => proc, probe: async () => 0, clock }).catch((e: unknown) => e);
    await clock.advance(serve.timeoutMs + PROBE_INTERVAL_MS);
    expect(await started).toMatchObject({ code: 'perf.serve.timeout', context: { timeoutMs: serve.timeoutMs } });
    expect(proc.stopped).toBe(1);
  });

  it('throws perf.serve.exit with the output when the process ends before it is ready', async () => {
    const clock = fakeClock();
    const proc = fakeProcess();
    const started = startServer(serve, '/app', { start: () => proc, probe: async () => 0, clock }).catch((e: unknown) => e);
    proc.exit(1);
    await clock.advance(PROBE_INTERVAL_MS);
    const err = await started;
    expect(err).toMatchObject({ code: 'perf.serve.exit', context: { code: 1 } });
    expect((err as Error).message).toContain('Error: port in use');
  });

  it('throws perf.serve.busy and starts nothing when the ready address answers before the start', async () => {
    const starts: string[] = [];
    const err = await startServer(serve, '/app', { start: (command) => (starts.push(command), fakeProcess()), probe: async () => 200, clock: fakeClock() }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'perf.serve.busy', context: { ready: serve.ready, status: 200 } });
    expect(starts).toEqual([]);
  });

  it('throws perf.serve.exit when the process ends while the ready probe answers 200', async () => {
    const proc = fakeProcess();
    const statuses = [0];
    const probe = async (): Promise<number> => {
      const status = statuses.shift();
      if (status !== undefined) return status;
      // Another server answers on the port while the started process fails to bind it.
      proc.exit(1);
      await Promise.resolve();
      return 200;
    };
    const err = await startServer(serve, '/app', { start: () => proc, probe, clock: fakeClock() }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'perf.serve.exit', context: { code: 1 } });
  });
});

describe('stopOnSignals', () => {
  function host(others = 0): SignalHost & { emitter: EventEmitter; kills: string[] } {
    const emitter = new EventEmitter();
    for (let i = 0; i < others; i++) emitter.on('SIGINT', () => undefined);
    const kills: string[] = [];
    return {
      emitter,
      kills,
      pid: 42,
      once: (sig, fn) => emitter.once(sig, fn),
      off: (sig, fn) => emitter.off(sig, fn),
      listenerCount: (sig) => emitter.listenerCount(sig),
      kill: (pid, sig) => kills.push(`${pid} ${sig}`),
    };
  }

  it('stops the server on SIGINT and sends the signal again for the default exit', () => {
    const h = host();
    let stops = 0;
    stopOnSignals(() => void (stops += 1), h);
    h.emitter.emit('SIGINT');
    expect(stops).toBe(1);
    expect(h.kills).toEqual(['42 SIGINT']);
    expect(h.emitter.listenerCount('SIGTERM')).toBe(0);
  });

  it('leaves the exit to another listener of the signal', () => {
    const h = host(1);
    let stops = 0;
    stopOnSignals(() => void (stops += 1), h);
    h.emitter.emit('SIGINT');
    expect(stops).toBe(1);
    expect(h.kills).toEqual([]);
  });

  it('removes its listeners when the release function runs', () => {
    const h = host();
    let stops = 0;
    const release = stopOnSignals(() => void (stops += 1), h);
    release();
    h.emitter.emit('SIGTERM');
    expect(stops).toBe(0);
    expect(h.emitter.listenerCount('SIGINT') + h.emitter.listenerCount('SIGTERM')).toBe(0);
  });
});

import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { PROBE_INTERVAL_MS, type ServedProcess, startServer } from '../../../src/index.mts';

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
});

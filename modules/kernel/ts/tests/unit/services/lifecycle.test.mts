import { EventEmitter } from 'node:events';
import { fakeClock } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { BootError, CLOCK, createApp, jsonLogger, provider, stopOnSignals } from '../../../src/index.mts';

function capture(): { lines: Array<Record<string, unknown>>; logger: ReturnType<typeof jsonLogger> } {
  const lines: Array<Record<string, unknown>> = [];
  return { lines, logger: jsonLogger({ write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) }) };
}

describe('app.stop: lame duck, drain, shutdown', () => {
  it('is draining during the lame-duck window, runs the drain hooks after it, then shuts down', async () => {
    const steps: string[] = [];
    const app = createApp({
      providers: [provider({ name: 'm', register: () => undefined, shutdown: () => void steps.push('shutdown') })],
      config: { kernel: { lifecycle: { lameDuckMs: 80, drainMs: 1_000 } } },
      logger: capture().logger,
    });
    const clock = fakeClock();
    app.instance(CLOCK, clock);
    await app.boot();
    const started = clock.now();
    const deadlines: number[] = [];
    app.lifecycle.onDrain('server', async ({ deadline }) => {
      steps.push(`drain at ${clock.now() - started} ms`);
      deadlines.push(deadline);
    });
    expect(app.lifecycle.state).toBe('running');
    const stopping = app.stop();
    expect(app.lifecycle.draining).toBe(true);
    expect(app.stop()).toBe(stopping);
    await clock.advance(79);
    expect(steps).toEqual([]);
    await clock.advance(1);
    await stopping;
    expect(steps).toEqual(['drain at 80 ms', 'shutdown']);
    expect(deadlines).toEqual([started + 80 + 1_000]);
    expect(app.lifecycle.state).toBe('stopped');
  });

  it('aborts a drain hook at the deadline, logs the open hook and still shuts down', async () => {
    const { lines, logger } = capture();
    let shutdown = false;
    const app = createApp({
      providers: [provider({ name: 'm', register: () => undefined, shutdown: () => void (shutdown = true) })],
      config: { kernel: { lifecycle: { lameDuckMs: 0, drainMs: 50 } } },
      logger,
    });
    const clock = fakeClock();
    app.instance(CLOCK, clock);
    await app.boot();
    let aborted = false;
    app.lifecycle.onDrain('stuck', ({ signal }) => new Promise<void>((resolve) => signal.addEventListener('abort', () => ((aborted = true), resolve()))));
    const stopping = app.stop();
    await clock.advance(49);
    expect(aborted).toBe(false);
    await clock.advance(1);
    await stopping;
    expect(aborted).toBe(true);
    expect(shutdown).toBe(true);
    expect(lines.find((l) => l.msg === 'kernel.drain.deadline')).toMatchObject({ level: 'warn', open: ['stuck'] });
  });

  it('throws kernel.drain for a failed hook after the shutdown ran', async () => {
    let shutdown = false;
    const app = createApp({
      providers: [provider({ name: 'm', register: () => undefined, shutdown: () => void (shutdown = true) })],
      config: { kernel: { lifecycle: { lameDuckMs: 0 } } },
      logger: capture().logger,
    });
    await app.boot();
    app.lifecycle.onDrain('bad', () => Promise.reject(new Error('boom')));
    await expect(app.stop()).rejects.toMatchObject({ code: 'kernel.drain' });
    expect(shutdown).toBe(true);
  });

  it('refuses two drain hooks with one name, and removes a hook', async () => {
    const app = createApp({ providers: [], config: { kernel: { lifecycle: { lameDuckMs: 0 } } }, logger: capture().logger });
    let ran = false;
    const remove = app.lifecycle.onDrain('a', async () => void (ran = true));
    expect(() => app.lifecycle.onDrain('a', async () => undefined)).toThrow(/drain hook named "a"/);
    remove();
    await app.stop();
    expect(ran).toBe(false);
  });

  it('has defaults of 5 s lame duck and 20 s drain, and names a bad key at createApp', () => {
    const app = createApp({ providers: [], config: {}, logger: capture().logger });
    expect(app.config.section('kernel')).toEqual({
      lifecycle: { lameDuckMs: 5_000, drainMs: 20_000 },
      role: 'all',
      remoteDb: false,
      dev: false,
      deployedEnvs: [],
      localDrivers: ['fake', 'log', 'memory'],
      allowLocalDrivers: [],
      sync: {},
    });
    expect(() => createApp({ providers: [], config: { kernel: { lifecycle: { drainMs: 0 } } } })).toThrow(BootError);
    expect(() => createApp({ providers: [], config: { kernel: { sync: { timeoutSeconds: 0 } } } })).toThrow(BootError);
  });
});

describe('stopOnSignals', () => {
  it('stops the app on the first signal and exits 0, and exits 1 at once on a second signal', async () => {
    const source = new EventEmitter();
    const app = createApp({ providers: [], config: { kernel: { lifecycle: { lameDuckMs: 30 } } }, logger: capture().logger });
    const clock = fakeClock();
    app.instance(CLOCK, clock);
    await app.boot();
    const codes: number[] = [];
    const done = new Promise<void>((resolve) => {
      stopOnSignals(app, {
        source,
        exit: (code) => {
          codes.push(code);
          if (codes.length === 2) resolve();
        },
      });
    });
    source.emit('SIGTERM');
    expect(app.lifecycle.draining).toBe(true);
    source.emit('SIGINT');
    await clock.advance(30);
    await done;
    expect(codes).toEqual([1, 0]);
  });

  it('removes its signal listeners when called', () => {
    const source = new EventEmitter();
    const app = createApp({ providers: [], config: {}, logger: capture().logger });
    const remove = stopOnSignals(app, { source, exit: () => undefined });
    expect(source.listenerCount('SIGTERM')).toBe(1);
    remove();
    expect(source.listenerCount('SIGTERM')).toBe(0);
  });
});

describe('app.lifecycle readiness', () => {
  it('is starting before boot ends and running after it', async () => {
    const app = createApp({ providers: [], config: {}, logger: capture().logger });
    expect(app.lifecycle.state).toBe('starting');
    expect(app.lifecycle.ready).toBe(false);
    const ready = app.lifecycle.whenReady();
    await app.boot();
    expect(app.lifecycle.state).toBe('running');
    expect(await ready).toBe(true);
  });

  it('stays starting while a readiness hold is open after boot', async () => {
    let release: () => void = () => undefined;
    const app = createApp({
      providers: [provider({ name: 'cfg', register: () => undefined, boot: (a) => void (release = a.lifecycle.hold('cfg.first-load')) })],
      config: {},
      logger: capture().logger,
    });
    await app.boot();
    expect(app.lifecycle.state).toBe('starting');
    expect(app.lifecycle.holds).toEqual(['cfg.first-load']);
    release();
    expect(app.lifecycle.state).toBe('running');
    expect(app.lifecycle.holds).toEqual([]);
  });

  it('refuses a readiness hold after the app is running', async () => {
    const app = createApp({ providers: [], config: {}, logger: capture().logger });
    await app.boot();
    expect(() => app.lifecycle.hold('late')).toThrow(expect.objectContaining({ code: 'kernel.lifecycle.hold' }));
  });

  it('answers false to a ready wait when the app stops before it is ready', async () => {
    const app = createApp({ providers: [], config: { kernel: { lifecycle: { lameDuckMs: 0 } } }, logger: capture().logger });
    const ready = app.lifecycle.whenReady();
    await app.stop();
    expect(await ready).toBe(false);
  });
});

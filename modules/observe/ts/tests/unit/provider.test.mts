import { BootError, createApp, DEV_RELEASE, NO_VERSION, provider } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ERRORS, type FakeErrorTracker, type FakeLogDriver, type FakeMetricsDriver, LOGS, METRICS, OBSERVE_REDACT_WORDS, observeProvider, REDACT_TERMS, redact } from '../../src/index.mts';

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const app = createApp({ providers: [observeProvider], config: { observe: config }, env: 'production' });
  const err = await app.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('observeProvider', () => {
  it('boots with the defaults: stdout logs, no metrics, no error tracker', async () => {
    const app = createApp({ providers: [observeProvider], config: {} });
    await app.boot();
    expect(app.get(LOGS).driver().name).toBe('stdout');
    expect(app.get(METRICS).driver().name).toBe('none');
    expect(app.get(ERRORS).driver().name).toBe('none');
    await app.shutdown();
  });

  it.each([
    [{ logs: { default: 'datadog', drivers: { datadog: {} } } }, 'observe.logs.drivers.datadog.apiKey'],
    [{ logs: { default: 'victorialogs' } }, 'observe.logs.drivers.victorialogs.url'],
    [{ metrics: { default: 'otlp' } }, 'observe.metrics.drivers.otlp.endpoint'],
    [{ errors: { default: 'sentry' } }, 'observe.errors.drivers.sentry.dsn'],
    [{ errors: { default: 'sentry', drivers: { sentry: { dsn: 'https://errors.example.com/42' } } } }, 'observe.errors.drivers.sentry.dsn'],
    [{ metrics: { default: 'statsd' } }, 'observe.metrics.default'],
  ])('a missing or bad key fails boot with BootError that names the key (%#)', async (config, key) => {
    const err = await bootError(config);
    expect(err.context.key).toBe(key);
    expect(err.message).toContain(key);
    expect(err.message).toContain('.env.production');
  });

  it('logger() writes through the default driver with the budget, and the metrics log driver uses LOGS', async () => {
    const app = createApp({
      providers: [observeProvider],
      config: {
        observe: {
          logs: { default: 'fake', level: 'info', budget: { perKey: 1, windowMs: 60_000 } },
          metrics: { default: 'log', drivers: { log: { intervalMs: 0 } } },
        },
      },
    });
    await app.boot();
    const log = app.get(LOGS).logger();
    log.debug('hidden');
    log.info('hello', { password: 'hunter2' });
    log.child({ requestId: 'r1' }).info('hello');
    app.get(METRICS).driver().counter('requests');
    const { lines } = app.get(LOGS).driver('fake') as FakeLogDriver;
    await app.shutdown();

    expect(lines.map((l) => l.msg)).toEqual(['hello', 'metric', 'hello suppressed 1 lines']);
    expect(lines[0]?.fields).toEqual({ version: NO_VERSION, release: DEV_RELEASE, password: '[redacted]' });
    expect(lines[1]?.fields.metric).toEqual({ type: 'counter', name: 'requests', tags: {}, value: 1 });
  });

  it('gives the log and error drivers version and release of config section stamp', async () => {
    const stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };
    const app = createApp({ providers: [observeProvider], config: { stamp, observe: { logs: { default: 'fake' }, errors: { default: 'fake' } } } });
    await app.boot();
    app.get(LOGS).logger().info('hello');
    await app.get(ERRORS).driver().capture(new Error('boom'));
    const { lines } = app.get(LOGS).driver() as FakeLogDriver;
    const tracker = app.get(ERRORS).driver() as FakeErrorTracker;
    await app.shutdown();

    expect(lines[0]?.fields).toEqual({ version: stamp.version, release: stamp.release });
    expect(tracker.release).toBe(stamp.release);
    expect(tracker.events.map((e) => e.release)).toEqual([stamp.release]);
  });

  it('refuses the removed sentry option release at boot and names the key', async () => {
    const err = await bootError({ errors: { default: 'sentry', drivers: { sentry: { dsn: 'https://k@errors.example.com/42', release: 'api@1.2.3' } } } });
    expect(err.context.key).toBe('observe.errors.drivers.sentry.release');
    expect(err.message).toContain('config section stamp');
  });

  it('shutdown flushes the metrics drivers', async () => {
    const app = createApp({ providers: [observeProvider], config: { observe: { metrics: { default: 'fake' } } } });
    await app.boot();
    const m = app.get(METRICS).driver() as FakeMetricsDriver;
    m.gauge('g', 3);
    await app.shutdown();
    expect(m.series.map((s) => s.name)).toEqual(['g']);
  });

  it('redacts by the words that a project binds to OBSERVE_REDACT_WORDS', async () => {
    const project = provider({ name: 'app', requires: ['observe'], register: (a) => a.instance(OBSERVE_REDACT_WORDS, [...REDACT_TERMS, 'iban']) });
    const app = createApp({ providers: [observeProvider, project], config: {} });
    await app.boot();
    expect(redact({ iban: 'DE89', password: 'p', name: 'Ada' })).toEqual({ iban: '[redacted]', password: '[redacted]', name: 'Ada' });
    await app.shutdown();
    // Shutdown gives the default rule its built-in terms back.
    expect(redact({ iban: 'DE89' })).toEqual({ iban: 'DE89' });
  });
});

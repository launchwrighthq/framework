import { hostname } from 'node:os';
import { BootError, createApp, parseProjectConfig } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { BATCHES_DROPPED_METRIC, type FakeLogDriver, type FakeMetricsDriver, LOGS, METRICS, observeProvider, sendLimits } from '../../../src/index.mts';
import { appTarget, UNCONFIGURED_EVENT } from '../../../src/services/managers.mts';

const apps: Array<ReturnType<typeof createApp>> = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.shutdown()));
});

describe('sendLimits', () => {
  it('counts each dropped batch on the default metrics driver with the driver tag', async () => {
    const app = createApp({ providers: [observeProvider], config: { observe: { metrics: { default: 'fake' }, maxPendingBatches: 4 } } });
    apps.push(app);
    await app.boot();
    const limits = sendLimits(app, 4);
    limits.onDrop('victorialogs');
    limits.onDrop('victorialogs');
    const m = app.get(METRICS).driver() as FakeMetricsDriver;
    await m.flush();
    expect(limits.maxPending).toBe(4);
    expect(m.series.map((s) => ({ name: s.name, tags: s.tags, value: s.type === 'counter' ? s.value : undefined }))).toEqual([
      { name: BATCHES_DROPPED_METRIC, tags: { driver: 'victorialogs' }, value: 2 },
    ]);
  });
});

/** A booted app with the given `observe` section. The fake log driver keeps the boot lines. */
async function booted(observe: Record<string, unknown>): Promise<ReturnType<typeof createApp>> {
  const app = createApp({ providers: [observeProvider], config: { observe } });
  apps.push(app);
  await app.boot();
  return app;
}

const unconfiguredLines = (app: ReturnType<typeof createApp>): unknown[] =>
  (app.get(LOGS).driver('fake') as FakeLogDriver).lines.filter((l) => l.msg === UNCONFIGURED_EVENT).map((l) => l.fields.driver);

describe('LogManager', () => {
  it('leaves out an optional victorialogs driver that has no url', async () => {
    const app = await booted({ logs: { default: 'fake', drivers: { victorialogs: { url: undefined, optional: true } } } });
    expect(app.get(LOGS).unconfigured).toEqual(['victorialogs']);
    expect(unconfiguredLines(app)).toEqual(['victorialogs']);
  });

  it('serves stdout when the default names an optional driver with an empty url', async () => {
    const app = await booted({ logs: { default: 'victorialogs', drivers: { victorialogs: { url: '', optional: true }, fake: {} } } });
    expect(app.get(LOGS).driver().name).toBe('stdout');
    expect(app.get(LOGS).unconfigured).toEqual(['victorialogs']);
  });

  it('builds an optional victorialogs driver that has a url', async () => {
    const app = await booted({ logs: { default: 'victorialogs', drivers: { victorialogs: { url: 'http://victorialogs.test:9428', optional: true } } } });
    expect(app.get(LOGS).driver().name).toBe('victorialogs');
    expect(app.get(LOGS).unconfigured).toEqual([]);
  });

  it('writes the unconfigured line once for two reports', async () => {
    const app = await booted({ logs: { default: 'fake', drivers: { victorialogs: { optional: true } } } });
    app.get(LOGS).reportUnconfigured();
    expect(unconfiguredLines(app)).toEqual(['victorialogs']);
  });

  it('refuses a victorialogs driver with no url and no optional key at boot', async () => {
    const app = createApp({ providers: [observeProvider], config: { observe: { logs: { default: 'victorialogs', drivers: { victorialogs: {} } } } } });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context.key).toBe('observe.logs.drivers.victorialogs.url');
  });
});

describe('MetricsManager', () => {
  it('serves no metrics when the default names an optional victoriametrics driver with no url', async () => {
    const app = await booted({ logs: { default: 'fake' }, metrics: { default: 'victoriametrics', drivers: { victoriametrics: { optional: true } } } });
    expect(app.get(METRICS).driver().name).toBe('none');
    expect(app.get(METRICS).unconfigured).toEqual(['victoriametrics']);
    expect(unconfiguredLines(app)).toEqual(['victoriametrics']);
  });

  it('leaves out an optional entry that names the victoriametrics driver by its driver key', async () => {
    const app = await booted({ logs: { default: 'fake' }, metrics: { default: 'fake', drivers: { store: { driver: 'victoriametrics', url: '', optional: true } } } });
    expect(app.get(METRICS).driver().name).toBe('fake');
    expect(app.get(METRICS).unconfigured).toEqual(['store']);
  });

  it('refuses a victoriametrics driver with no url and no optional key at boot', async () => {
    const app = createApp({ providers: [observeProvider], config: { observe: { metrics: { default: 'victoriametrics' } } } });
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context.key).toBe('observe.metrics.drivers.victoriametrics.url');
  });
});

describe('appTarget', () => {
  it('gives the app and its instance on this host, and nothing outside an app', () => {
    const project = parseProjectConfig({ apps: { api: { runtime: 'node' } } });
    const named = createApp({ providers: [], config: {}, app: 'api', project });
    const bare = createApp({ providers: [], config: {} });
    expect([appTarget(named), appTarget(bare)]).toEqual([{ app: 'api', instance: `api@${hostname()}` }, {}]);
  });
});

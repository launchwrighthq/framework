import { createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { BATCHES_DROPPED_METRIC, type FakeMetricsDriver, METRICS, observeProvider, sendLimits } from '../../../src/index.mts';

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

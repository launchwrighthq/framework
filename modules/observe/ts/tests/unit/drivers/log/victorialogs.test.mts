import type { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { driverLogger, VictoriaLogsDriver } from '../../../../src/index.mts';
import { recorded } from '../../../support/recorded.mts';
import { stalledFetch } from '../../../support/stalled.mts';

describe('VictoriaLogsDriver.query', () => {
  it('reads LogsQL lines back, the newest first, without the stream keys', async () => {
    const fetch = recorded('victorialogs/query.json');
    const d = new VictoriaLogsDriver({ url: 'http://victorialogs:9428' }, { fetch });
    const entries = await d.query({ text: 'error', since: new Date('2027-01-15T07:00:00Z'), until: new Date('2027-01-15T08:00:00Z'), limit: 50 });
    expect(entries).toEqual([
      { time: '2027-01-15T07:40:00Z', level: 'warn', msg: 'render error', fields: { service: 'api', route: '/v1/a' } },
      { time: '2027-01-15T07:10:00Z', level: 'error', msg: 'job failed', fields: { service: 'api', job: 'export' } },
    ]);
    expect(fetch.remaining()).toBe(0);
  });
});

describe('VictoriaLogsDriver on a stalled endpoint', () => {
  it('keeps the pending batches at the cap, counts drops and returns each log call at once', () => {
    const maxPending = 10;
    const drops: string[] = [];
    const d = new VictoriaLogsDriver({ url: 'http://victorialogs:9428', batchSize: 10, flushMs: 0 }, { fetch: stalledFetch(), limits: { maxPending, onDrop: (n) => drops.push(n) } });
    const log = driverLogger(d);
    for (let i = 0; i < 1000; i++) log.info('line', { i });
    // 1,000 lines in batches of 10 give 100 batches: the cap keeps 10 and drops 90.
    expect(d.pendingBatches).toBe(maxPending);
    expect(drops).toHaveLength(100 - maxPending);
    expect(drops[0]).toBe('victorialogs');
  });

  it('fails a hung send with observe.log.send after timeoutMs', async () => {
    const d = new VictoriaLogsDriver({ url: 'http://victorialogs:9428', timeoutMs: 20 }, { fetch: stalledFetch() });
    await d.write({ level: 'info', msg: 'x' });
    const err = await d.flush().then(
      () => undefined,
      (e: unknown) => e as LaunchwrightError,
    );
    expect(err?.code).toBe('observe.log.send');
    expect((err?.cause as LaunchwrightError | undefined)?.code).toBe('observe.http.unavailable');
  });
});

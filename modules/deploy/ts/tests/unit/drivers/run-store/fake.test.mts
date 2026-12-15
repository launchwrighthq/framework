import { describe, expect, it } from 'vitest';
import { FakeRunStore, type RunRecord } from '../../../../src/index.mts';

const RECORD: RunRecord = { run: 'r-20261215-1012-a1b2', environment: 'production', commit: 'a'.repeat(40), host: 'laptop', result: 'running', apply: true, startedAt: '2026-12-15T10:12:00.000Z', steps: [], releases: {} };

describe('FakeRunStore', () => {
  it('records each write and writeLog in call order as copies', async () => {
    const store = new FakeRunStore();
    const record = structuredClone(RECORD);
    await store.write('production', record);
    record.result = 'ok';
    await store.writeLog('production', RECORD.run, 'release', 'line 1\n');
    await store.write('production', record);
    expect([store.writes.map((w) => w.record.result), store.logWrites]).toEqual([
      ['running', 'ok'],
      [{ environment: 'production', run: RECORD.run, step: 'release', text: 'line 1\n' }],
    ]);
  });

  it('fails write and writeLog with deploy.run.store while failWrites is set', async () => {
    const store = new FakeRunStore();
    store.failWrites = 'the bucket is gone';
    await expect(store.write('production', RECORD)).rejects.toMatchObject({ code: 'deploy.run.store', message: 'run store fake: the bucket is gone' });
    await expect(store.writeLog('production', RECORD.run, 'release', 'x')).rejects.toMatchObject({ code: 'deploy.run.store' });
    expect([store.writes, store.logWrites]).toEqual([[], []]);
  });

  it('names the run keys of its requires setting', () => {
    expect(new FakeRunStore({ requires: ['RUNS_BUCKET_KEY'] }).requires()).toEqual(['RUNS_BUCKET_KEY']);
  });
});

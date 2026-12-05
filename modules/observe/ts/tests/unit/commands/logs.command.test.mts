import { type App, DEV_RELEASE, NO_VERSION } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { LOGS, logsCommand, sinceTime } from '../../../src/index.mts';
import { observeApp, runCliCommand } from '../../support/app.mts';

let app: App | undefined;
afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

describe('lw logs', () => {
  it('prints the matching lines of the last window, the newest first', async () => {
    const booted = await observeApp();
    app = booted.app;
    const d = app.get(LOGS).driver();
    await d.write({ level: 'error', msg: 'job failed', time: new Date('2027-01-15T07:50:00Z'), fields: { job: 'export' } });
    await d.write({ level: 'info', msg: 'job done', time: new Date('2027-01-15T07:55:00Z') });
    await d.write({ level: 'error', msg: 'job failed', time: new Date('2027-01-15T07:00:00Z') });
    const r = await runCliCommand(logsCommand, ['job', '--since', '15m'], app);
    const stamp = JSON.stringify({ version: NO_VERSION, release: DEV_RELEASE });
    expect(r).toEqual({
      code: 0,
      out: [`2027-01-15T07:55:00.000Z info  job done ${stamp}`, `2027-01-15T07:50:00.000Z error job failed ${stamp.slice(0, -1)},"job":"export"}`],
      err: ['2 lines from fake'],
    });
  });

  it('refuses a driver that cannot read lines back', async () => {
    const booted = await observeApp();
    app = booted.app;
    const r = await runCliCommand(logsCommand, ['--driver', 'stdout'], app);
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe('the log driver stdout cannot read lines back; use victorialogs or datadog');
  });
});

describe('sinceTime', () => {
  it('reads a duration back from now and an ISO time', () => {
    const now = Date.parse('2027-01-15T08:00:00Z');
    expect(sinceTime('2h', now).toISOString()).toBe('2027-01-15T06:00:00.000Z');
    expect(sinceTime('2027-01-14T00:00:00Z', now).toISOString()).toBe('2027-01-14T00:00:00.000Z');
  });
});

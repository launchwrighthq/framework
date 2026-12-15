import { jsonLogger, type App } from '@launchwrighthq/kernel';
import { registeredSchedules, standaloneContext } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import {
  STATUS_EDGE_SILENCE_SCHEDULE,
  STATUS_MAIL_PULL_SCHEDULE,
  STATUS_WATCHDOG_SCHEDULE,
  statusEdgeSilenceJob,
  statusWatchdogJob,
} from '../../../../src/status/index.mts';
import { inboundApp } from '../../../support/inbound.mts';
import { HOME } from '../../../support/router.mts';

const MINUTE = 60_000;
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

const ctxOf = (app: App, kind: string) =>
  standaloneContext({ id: 'j1', kind, attempts: 1, maxAttempts: 1, tenantId: null, container: app, log: jsonLogger({ write: () => undefined }) });

describe('statusWatchdogJob', () => {
  it('schedules the Watchdog and Worker checks every minute when both senders are set', async () => {
    await inboundApp({}, apps);
    const names = registeredSchedules().map((s) => [s.name, s.cron]);
    expect(names).toEqual(expect.arrayContaining([[STATUS_WATCHDOG_SCHEDULE, '* * * * *'], [STATUS_EDGE_SILENCE_SCHEDULE, '* * * * *']]));
    expect(names.map(([n]) => n)).not.toContain(STATUS_MAIL_PULL_SCHEDULE);
  });

  it('sends alertmanager.watchdog.silent once after 10 minutes without a Watchdog', async () => {
    const { app, bot, clock } = await inboundApp({}, apps);
    for (let i = 0; i <= 11; i += 1) {
      await statusWatchdogJob.handle(undefined, ctxOf(app, statusWatchdogJob.kind));
      await clock.advance(MINUTE);
    }
    expect(bot.sends(HOME).map((c) => String(c.params.text).split('\n').slice(0, 2))).toEqual([
      ['🔴 <b>CRITICAL</b>  #alerts', '<b>Alertmanager sent no Watchdog alert: the monitoring stack or its path to the status app is down</b>'],
    ]);
  });

  it('sends uptime.edge.silent from the Worker check job', async () => {
    const { app, bot, clock } = await inboundApp({}, apps);
    for (let i = 0; i <= 5; i += 1) {
      await statusEdgeSilenceJob.handle(undefined, ctxOf(app, statusEdgeSilenceJob.kind));
      await clock.advance(MINUTE);
    }
    expect(bot.sends(HOME)).toHaveLength(1);
  });
});

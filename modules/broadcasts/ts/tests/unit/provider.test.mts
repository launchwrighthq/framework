// broadcastsProvider: the leaves, the notify type for the configured channels, the schedules of the
// start and repair jobs, and the bindings that wait for an optional peer.
import { NOTIFY } from '@launchwrighthq/notify';
import { registeredSchedules } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { BROADCAST_GROUPS, BROADCAST_TRANSLATOR, MESSAGE_TYPE } from '../../src/index.mts';
import { type TestApp, testApp } from '../support/app.mts';

let t: TestApp;
afterEach(async () => {
  await t.app.shutdown();
});

describe('broadcastsProvider', () => {
  it('registers the leaves and the message type with a renderer per configured channel', async () => {
    t = await testApp({ broadcasts: { channels: ['telegram', 'in-app'] } });
    expect(t.app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['broadcasts.read', 'broadcasts.write', 'broadcasts.send', 'broadcasts.templates.write']));
    expect(Object.keys(t.app.get(NOTIFY).catalog.get(MESSAGE_TYPE).channels)).toEqual(['telegram', 'in-app']);
  });

  it('schedules the start and repair jobs on broadcasts.cron', async () => {
    t = await testApp({ broadcasts: { cron: '*/5 * * * *' } });
    const mine = registeredSchedules().filter((s) => s.name.startsWith('broadcasts.'));
    expect(mine.map((s) => [s.name, s.cron, s.def.kind]).sort()).toEqual([
      ['broadcasts.resume', '*/5 * * * *', 'broadcasts.resume'],
      ['broadcasts.start', '*/5 * * * *', 'broadcasts.start'],
    ]);
  });

  it('keeps the schedules of one app when another app in the process shuts down', async () => {
    const first = await testApp();
    t = await testApp();
    await first.app.shutdown();
    expect(registeredSchedules().map((s) => s.name)).toEqual(expect.arrayContaining(['broadcasts.start', 'broadcasts.resume']));
  });

  it('binds no group source and no translator without abtests and llm', async () => {
    t = await testApp();
    expect([t.app.has(BROADCAST_GROUPS), t.app.has(BROADCAST_TRANSLATOR)]).toEqual([false, false]);
  });
});

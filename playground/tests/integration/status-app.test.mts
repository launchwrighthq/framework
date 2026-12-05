// The status app posts one Telegram status message, edits it on the next run, and alerts on a
// state change. The playground boots with the `ops/status` provider and a fake status probe; every
// Bot API call goes to the fake Bot API of the telegram module. The module's own test
// (modules/ops/tests/unit/status-app.test.mts) covers the edge cases: 429, deleted message, HTML.
import { OPS_ALERT_SINKS, OPS_STATUS, type FakeAlertSink, type FakeStatusProbe } from '@launchwrighthq/ops';
import { opsStatusProvider, statusAppFrom } from '@launchwrighthq/ops/status';
import { FakeBotApi } from '@launchwrighthq/telegram/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type Booted, bootPlayground, configWith } from '../support/playground.mts';

/** A test bot token of the fake Bot API, read from the fake secrets store. Not a real token. */
const TOKEN = '7000000001:StatusTestTokenAAAAAAAAAAAAAAAAAAAAA';
const CHAT = '-1001234567890';

const open: Booted[] = [];
afterEach(async () => {
  for (const b of open.splice(0)) await b.app.shutdown();
});

describe('status app with the fake Bot API', () => {
  it('posts one message, edits it on the next run, and alerts once on a state change', async () => {
    const config = configWith((c) => {
      const secrets = c.modules['secrets'] as { drivers: Record<string, unknown> };
      c.modules['secrets'] = { ...secrets, drivers: { ...secrets.drivers, fake: { values: { TG_STATUS_TOKEN: TOKEN } } } };
      c.modules['ops'] = { status: { drivers: { fake: {} } }, alerts: { default: 'fake' } };
      // A top-level config key is a section of its own, as `opsStatus` of the status submodule.
      c['opsStatus'] = { chatId: CHAT, botToken: { secret: 'TG_STATUS_TOKEN' } };
    });
    const booted = await bootPlayground({ config, extra: [opsStatusProvider] });
    open.push(booted);
    const bot = new FakeBotApi();
    let now = new Date('2026-11-11T12:00:00.000Z');
    const status = statusAppFrom(booted.app, { api: { fetch: (url, init) => bot.fetch(url, init), sleep: async () => undefined }, now: () => now });
    const probe = booted.app.get(OPS_STATUS).driver('fake') as FakeStatusProbe;
    const sink = booted.app.get(OPS_ALERT_SINKS).driver() as FakeAlertSink;

    const first = await status.run();
    expect(first).toMatchObject({ action: 'posted', alerted: [] });
    expect(bot.callsOf('sendMessage')).toEqual([expect.objectContaining({ chat_id: CHAT, parse_mode: 'HTML' })]);
    const messageId = first.messageId;

    now = new Date(now.getTime() + 300_000);
    expect(await status.run()).toMatchObject({ action: 'edited', messageId, alerted: [] });
    expect(bot.callsOf('editMessageText')).toEqual([expect.objectContaining({ chat_id: CHAT, message_id: messageId })]);
    expect(bot.callsOf('sendMessage')).toHaveLength(1);

    probe.scenario = 'low';
    now = new Date(now.getTime() + 300_000);
    const changed = await status.run();
    expect(changed.alerted).toEqual([{ supplier: 'fake', kind: 'probe', to: 'fail' }]);
    expect(bot.callsOf('editMessageText')).toHaveLength(2);
    expect(bot.callsOf('sendMessage').at(-1)?.text).toContain('<b>FAIL</b> fake');
    expect(sink.delivered.map((a) => a.key)).toEqual(['ops.status.change.fake.probe.fail']);
  });
});

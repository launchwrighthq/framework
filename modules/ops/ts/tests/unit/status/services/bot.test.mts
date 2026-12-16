import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opsTables } from '../../../../src/schema.mts';
import { escapeHtml } from '@launchwrighthq/kernel';
import { ALERTS_USAGE, JOIN_HINT, NOT_OWNER, statusTables } from '../../../../src/status/index.mts';
import { HOME, GROUP, makeEvent, routerRig } from '../../../support/router.mts';
import { command, membership, OWNER, replies, STRANGER, type StatusBotRig, statusBotRig } from '../../../support/status-bot.mts';

let db: Db;
let rig: StatusBotRig;
beforeEach(async () => {
  db = await createTestDb([...statusTables, ...opsTables]);
  rig = statusBotRig(db);
});
afterEach(async () => {
  await db.close();
});

const send = (text: string, from = OWNER, chat = GROUP) => rig.runtime.process(rig.bot, command(text, from, chat));

describe('status bot group join', () => {
  it('adds a joined group in the off state with one hint, and routes an event to the home chat only', async () => {
    await rig.runtime.process(rig.bot, membership('member'));
    await rig.runtime.process(rig.bot, membership('administrator'));
    expect(await rig.chats.get(GROUP)).toMatchObject({ state: 'off', title: 'ops', home: false });
    expect(replies(rig)).toEqual(['👋 <b>Status bot is here. Alerts are off.</b>\n\nAn owner turns them on with /alerts on']);
    expect(rig.api.callsOf('sendMessage')[0]).toMatchObject({ parse_mode: 'HTML' });
    const routed = await routerRig(db, {}, { clock: rig.clock }).router.route(makeEvent({ severity: 'critical' }));
    expect(routed.delivered).toEqual([HOME]);
  });

  it('turns the group removed when the bot leaves or is kicked', async () => {
    await rig.runtime.process(rig.bot, membership('member'));
    await rig.runtime.process(rig.bot, membership('kicked'));
    expect((await rig.chats.get(GROUP))?.state).toBe('removed');
    await rig.runtime.process(rig.bot, membership('member'));
    expect((await rig.chats.get(GROUP))?.state).toBe('off');
    expect(replies(rig)).toEqual([JOIN_HINT, JOIN_HINT]);
  });

  it('keeps the home chat on and posts no hint when the bot joins it', async () => {
    await rig.chats.ensureHome(HOME);
    await rig.runtime.process(rig.bot, membership('member', HOME));
    expect(await rig.chats.get(HOME)).toMatchObject({ state: 'on', home: true });
    expect(replies(rig, HOME)).toEqual([]);
  });
});

describe('status bot owner check', () => {
  const ownerCommands = ['/alerts on', '/alerts off', '/alerts level critical', '/alerts sources uptime', '/alerts quiet 22-07', '/mute probe.* 1h', '/unmute probe.*', '/sweep', '/errors'];

  it.each(ownerCommands)('refuses %s from a non-owner and changes no row', async (text) => {
    await rig.chats.join(GROUP, 'ops');
    await rig.mutes.add('probe.*', new Date('2026-12-14T00:00:00Z'), OWNER.id);
    await send(text, STRANGER);
    expect(replies(rig)).toEqual(['⛔ Only an owner can run this command.']);
    expect(await rig.chats.get(GROUP)).toMatchObject({ state: 'off', level: 'warning', sources: 'all', quietFrom: null, quietTo: null });
    expect(await rig.mutes.active(rig.clock.date())).toEqual([{ pattern: 'probe.*', until: new Date('2026-12-14T00:00:00Z'), setBy: OWNER.id }]);
    expect(rig.status.sweeps).toBe(0);
  });

  it('refuses every owner command when opsStatus has no owners', async () => {
    rig = statusBotRig(db, {});
    await send('/alerts on');
    expect(replies(rig)).toEqual([NOT_OWNER]);
  });

  it('turns the chat on for an owner, and an event then reaches the group', async () => {
    await rig.runtime.process(rig.bot, membership('member'));
    await send('/alerts on');
    expect((await rig.chats.get(GROUP))?.state).toBe('on');
    expect(replies(rig).at(-1)).toBe('🔔 <b>Alerts on for this chat</b>\n\nLevel: warning and up\nSources: all\nQuiet hours: off');
    const routed = await routerRig(db, {}, { clock: rig.clock }).router.route(makeEvent());
    expect(routed.delivered.sort()).toEqual([HOME, GROUP].sort());
  });

  it('answers in the chat where the command ran, also in the home chat', async () => {
    await send('/alerts level critical', OWNER, HOME);
    expect(await rig.chats.get(HOME)).toMatchObject({ home: true, state: 'on', level: 'critical' });
    expect(replies(rig, HOME)).toHaveLength(1);
    expect(replies(rig, GROUP)).toEqual([]);
  });
});

describe('status bot /alerts', () => {
  it('sets the level and the sources, so the group gets an uptime critical only', async () => {
    await rig.runtime.process(rig.bot, membership('member'));
    for (const text of ['/alerts on', '/alerts level critical', '/alerts sources uptime']) await send(text);
    expect(await rig.chats.get(GROUP)).toMatchObject({ state: 'on', level: 'critical', sources: ['uptime'] });
    const router = routerRig(db, {}, { clock: rig.clock }).router;
    const routed = await router.routeMany([
      makeEvent({ source: 'uptime', key: 'uptime.api', severity: 'critical' }),
      makeEvent({ source: 'probe', key: 'probe.vast', severity: 'critical' }),
      makeEvent({ source: 'uptime', key: 'uptime.web', severity: 'warning' }),
    ]);
    expect(routed.map((r) => r.delivered.includes(GROUP))).toEqual([true, false, false]);
  });

  it('sets and clears the quiet hours', async () => {
    await send('/alerts quiet 22-07');
    expect(await rig.chats.get(GROUP)).toMatchObject({ quietFrom: 22, quietTo: 7 });
    expect(replies(rig).at(-1)?.split('\n')[0]).toBe('🌙 <b>Quiet hours 22-07 UTC</b>');
    expect(replies(rig).at(-1)).toContain('Quiet hours: 22-07 UTC');
    await send('/alerts quiet off');
    expect(replies(rig).at(-1)?.split('\n')[0]).toBe('🌙 <b>Quiet hours off</b>');
    expect(await rig.chats.get(GROUP)).toMatchObject({ quietFrom: null, quietTo: null });
  });

  it.each(['/alerts', '/alerts level fatal', '/alerts sources', '/alerts quiet 25-07', '/alerts quiet 7-7', '/alerts on now'])('answers the usage to %s', async (text) => {
    await send(text);
    expect(replies(rig)).toEqual([escapeHtml(ALERTS_USAGE)]);
  });
});

describe('status bot mutes', () => {
  it('mutes probe.vast/* for one hour through the command, then the next event passes', async () => {
    await send('/mute probe.vast/* 1h');
    expect(replies(rig)).toEqual(['🔕 <b>Muted</b> <code>probe.vast/*</code>\n\nUntil 2026-12-13 13:00 UTC.']);
    const router = routerRig(db, {}, { clock: rig.clock }).router;
    const vast = makeEvent({ key: 'probe.vast/main.balance' });
    expect(await router.route(vast)).toMatchObject({ muted: true, delivered: [] });
    await rig.clock.advance(3_600_000);
    expect((await router.route(vast)).delivered).toEqual([HOME]);
  });

  it('lists the active mutes for any member and ends one with /unmute', async () => {
    await send('/mute probe.vast/* 2h');
    await send('/mute uptime.* 30m');
    await send('/mutes', STRANGER);
    expect(replies(rig).at(-1)).toBe(
      ['🔕 <b>Active mutes</b>', '', `<code>uptime.*</code> until 2026-12-13 12:30 UTC, set by ${OWNER.id}`, `<code>probe.vast/*</code> until 2026-12-13 14:00 UTC, set by ${OWNER.id}`].join('\n'),
    );
    await send('/unmute uptime.*');
    await send('/unmute uptime.*');
    expect(replies(rig).slice(-2)).toEqual(['🔔 Unmuted <code>uptime.*</code>.', 'No mute has the pattern <code>uptime.*</code>.']);
    expect((await rig.mutes.active(rig.clock.date())).map((m) => m.pattern)).toEqual(['probe.vast/*']);
  });

  it.each(['/mute probe.vast/* 8d', '/mute probe.vast/*', '/mute probe.vast/* 0h', '/mute probe.vast/* soon'])('refuses %s with the usage', async (text) => {
    await send(text);
    expect(replies(rig)[0]).toMatch(/^Usage: \/mute/);
    expect(await rig.mutes.active(rig.clock.date())).toEqual([]);
  });
});

describe('status bot /help, /status and /sweep', () => {
  it('lists only the commands that the sender may run', async () => {
    await send('/help', STRANGER);
    await send('/help', OWNER);
    const [member, owner] = replies(rig);
    expect(member?.split('\n').map((l) => l.split(':')[0])).toEqual(['ℹ️ <b>Commands</b>', '', '<b>Mutes</b>', '/mutes', '', '<b>Status</b>', '/status', '/help']);
    expect(owner?.split('\n').map((l) => l.split(':')[0])).toEqual([
      'ℹ️ <b>Commands</b>',
      '',
      '<b>Alerts</b>',
      '/alerts on|off|level|sources|quiet',
      '',
      '<b>Mutes</b>',
      '/mute &lt;key-pattern&gt; &lt;duration&gt;',
      '/unmute &lt;key-pattern&gt;',
      '/mutes',
      '',
      '<b>Status</b>',
      '/status',
      '/sweep',
      '/errors [window]',
      '/help',
    ]);
  });

  it('posts the board in the chat of /status for any member', async () => {
    await send('/status', STRANGER);
    expect(rig.status.boards).toEqual([GROUP]);
  });

  it('answers a second /sweep while the first runs that one runs', async () => {
    rig.status.hold = true;
    const first = send('/sweep');
    await rig.status.started;
    await send('/sweep');
    rig.status.release();
    await first;
    expect(replies(rig)).toEqual(['A sweep or a run is going on. Its board follows when it ends.', 'Sweep done: 0 probes read, 0 events.']);
    expect(rig.status.sweeps).toBe(1);
  });
});

import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatTakes, inQuietHours, type StatusChat, StatusChatStore, StatusMuteStore, statusTables } from '../../../../src/status/index.mts';

const HOME = '-1001';
const GROUP = '-1002';

let db: Db;
let chats: StatusChatStore;
let mutes: StatusMuteStore;
beforeEach(async () => {
  db = await createTestDb(statusTables);
  chats = new StatusChatStore(db, fakeClock('2026-12-13T12:00:00Z'));
  mutes = new StatusMuteStore(db);
});
afterEach(async () => {
  await db.close();
});

describe('StatusChatStore', () => {
  it('adds a joined chat in the off state once', async () => {
    expect(await chats.join(GROUP, 'ops')).toMatchObject({ joined: true, chat: { chatId: GROUP, state: 'off', level: 'warning', sources: 'all', home: false } });
    expect(await chats.join(GROUP, 'ops renamed')).toMatchObject({ joined: false, chat: { title: 'ops renamed', state: 'off' } });
  });

  it('revives a removed chat as off', async () => {
    await chats.join(GROUP, 'ops');
    await chats.update(GROUP, { state: 'on' });
    expect(await chats.remove(GROUP)).toBe(true);
    expect((await chats.get(GROUP))?.state).toBe('removed');
    expect(await chats.join(GROUP, 'ops')).toMatchObject({ joined: true, chat: { state: 'off' } });
  });

  it('changes only the fields of a patch', async () => {
    await chats.join(GROUP, 'ops');
    const patch = { state: 'on', level: 'critical', sources: ['uptime'], quietFrom: 22, quietTo: 7 } as const;
    expect(await chats.update(GROUP, { ...patch, sources: [...patch.sources] })).toMatchObject({ ...patch, title: 'ops' });
    expect(await chats.update('-404', { state: 'on' })).toBeUndefined();
  });

  it('makes a home chat that is on at info and keeps later changes', async () => {
    expect(await chats.ensureHome(HOME)).toMatchObject({ chatId: HOME, state: 'on', level: 'info', sources: 'all', home: true });
    await chats.update(HOME, { level: 'warning' });
    expect((await chats.ensureHome(HOME)).level).toBe('warning');
  });

  it('moves the home flag to a new home chat', async () => {
    await chats.ensureHome(HOME);
    await chats.ensureHome(GROUP);
    expect((await chats.list()).map((c) => [c.chatId, c.home])).toEqual([
      [HOME, false],
      [GROUP, true],
    ]);
  });
});

describe('StatusMuteStore', () => {
  it('lists the mutes that have not ended', async () => {
    const now = new Date('2026-12-13T12:00:00Z');
    await mutes.add('probe.vast/*', new Date(now.getTime() + 3_600_000), 42);
    await mutes.add('uptime.*', new Date(now.getTime() - 1), 42);
    expect(await mutes.active(now)).toEqual([{ pattern: 'probe.vast/*', until: new Date(now.getTime() + 3_600_000), setBy: 42 }]);
    expect(await mutes.remove('probe.vast/*')).toBe(true);
    expect(await mutes.remove('probe.vast/*')).toBe(false);
    expect(await mutes.active(now)).toEqual([]);
  });
});

const chat = (over: Partial<StatusChat>): StatusChat => ({ chatId: GROUP, title: null, state: 'on', level: 'warning', sources: 'all', quietFrom: null, quietTo: null, home: false, ...over });

describe('chatTakes', () => {
  it('needs the on state, the level and the source', () => {
    expect(chatTakes(chat({}), { severity: 'warning', source: 'probe' })).toBe(true);
    expect(chatTakes(chat({}), { severity: 'info', source: 'probe' })).toBe(false);
    expect(chatTakes(chat({ state: 'off' }), { severity: 'critical', source: 'probe' })).toBe(false);
    expect(chatTakes(chat({ sources: ['uptime'] }), { severity: 'critical', source: 'probe' })).toBe(false);
  });
});

describe('inQuietHours', () => {
  it('reads a range across midnight in the time zone', () => {
    const quiet = { quietFrom: 22, quietTo: 7 };
    // 21:30 UTC is 22:30 in Berlin in December.
    expect(inQuietHours(quiet, new Date('2026-12-13T21:30:00Z'), 'Europe/Berlin')).toBe(true);
    expect(inQuietHours(quiet, new Date('2026-12-13T21:30:00Z'), 'UTC')).toBe(false);
    expect(inQuietHours(quiet, new Date('2026-12-14T06:59:00Z'), 'UTC')).toBe(true);
    expect(inQuietHours({ quietFrom: null, quietTo: null }, new Date('2026-12-14T03:00:00Z'), 'UTC')).toBe(false);
  });
});

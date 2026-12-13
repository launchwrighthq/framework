import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opsTables } from '../../../../src/schema.mts';
import { FakeInboxDriver, type InboxMail, MailPull, mailEvent, opsStatusConfig, PULL_LIMIT, statusTables } from '../../../../src/status/index.mts';
import { HOME, routerRig } from '../../../support/router.mts';

let db: Db;
beforeEach(async () => {
  db = await createTestDb([...statusTables, ...opsTables]);
});
afterEach(async () => {
  await db.close();
});

function makeMail(i: number, overrides: Partial<InboxMail> = {}): InboxMail {
  const at = new Date(Date.parse('2026-12-13T09:00:00Z') + i * 60_000).toISOString();
  return { id: `m${i}`, from: 'alerts@mon.example.com', to: 'alerts@example.com', subject: `Backup ${i} failed`, text: `run ${i}`, date: at, messageId: `<m${i}@example.com>`, ...overrides };
}

function pullRig(mails: InboxMail[], since = '2026-12-13T00:00:00Z') {
  const rig = routerRig(db);
  const inbox = new FakeInboxDriver();
  for (const m of mails) inbox.add(m);
  const config = opsStatusConfig.parse({ chatId: HOME, botToken: { secret: 'TG_STATUS_TOKEN' }, mail: { since, inbox: { driver: 'fake' } } });
  const pull = new MailPull({ config, inbox, router: rig.router, log: jsonLogger({ write: () => undefined }) });
  return { rig, inbox, pull };
}

describe('MailPull', () => {
  it('routes the unread mail since the start time, oldest first, and marks it read', async () => {
    const { rig, inbox, pull } = pullRig([makeMail(2), makeMail(1), makeMail(0, { date: '2026-12-12T23:00:00.000Z' })]);
    expect((await pull.run()).read).toBe(2);
    expect(rig.bot.sends(HOME).map((c) => String(c.params.text).split('\n')[0])).toEqual(['<b>WARNING</b> mail: Backup 1 failed', '<b>WARNING</b> mail: Backup 2 failed']);
    expect([...inbox.seen]).toEqual(['m1', 'm2']);
    expect((await pull.run()).read).toBe(0);
  });

  it('reads at most 15 mails in one run', async () => {
    const { pull } = pullRig(Array.from({ length: PULL_LIMIT + 2 }, (_, i) => makeMail(i)));
    expect((await pull.run()).read).toBe(PULL_LIMIT);
    expect((await pull.run()).read).toBe(2);
  });

  it('sends nothing for a mail that the Worker pushed before', async () => {
    const { rig, pull } = pullRig([makeMail(1)]);
    await rig.router.route(mailEvent(makeMail(1)));
    const run = await pull.run();
    expect(run.routed.map((r) => r.duplicate)).toEqual([true]);
    expect(rig.bot.sends(HOME)).toHaveLength(1);
  });

  it('keeps a mail unread when it reaches no chat, and marks the mails before it read', async () => {
    const { rig, inbox, pull } = pullRig([makeMail(1), makeMail(2)]);
    await rig.router.route(mailEvent(makeMail(1)));
    rig.bot.failing.add(HOME);
    await expect(pull.run()).rejects.toMatchObject({ code: 'ops.status.mail.route' });
    expect([...inbox.seen]).toEqual(['m1']);
  });
});

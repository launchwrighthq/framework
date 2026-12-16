import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../../../../src/index.mts';
import { opsTables } from '../../../../src/schema.mts';
import { FOLD_AFTER, statusTables, TELEGRAM_TEXT_LIMIT } from '../../../../src/status/index.mts';
import { FakeBotApi } from '../../../support/bot-api.mts';
import { GROUP, HOME, makeEvent, type RouterRig, routerRig } from '../../../support/router.mts';

const HOUR_MS = 3_600_000;

let db: Db;
beforeEach(async () => {
  db = await createTestDb([...statusTables, ...opsTables]);
});
afterEach(async () => {
  await db.close();
});

const textOf = (call: { params: Record<string, unknown> } | undefined): string => String(call?.params.text);

/** A rig with the group joined and turned on with `patch`. */
async function withGroup(patch: Parameters<RouterRig['chats']['update']>[1], opsStatus: Record<string, unknown> = {}): Promise<RouterRig> {
  const rig = routerRig(db, opsStatus);
  await rig.chats.join(GROUP, 'ops group');
  await rig.chats.update(GROUP, { state: 'on', ...patch });
  return rig;
}

describe('StatusRouter', () => {
  it('stores the event with its routing and message id', async () => {
    const rig = routerRig(db);
    const event = makeEvent({ body: 'balance 12.00 USD', labels: { env: 'production' }, link: 'https://grafana.example.com/d/1' });
    const result = await rig.router.route(event);
    expect(result).toMatchObject({ delivered: [HOME], dropped: false, muted: false, held: false, duplicate: false });
    const stored = await rig.events.get(result.eventId);
    expect(stored?.event).toEqual(event);
    expect(stored?.routing).toMatchObject({ chats: [HOME], dropped: false, muted: false, held: false });
    expect(stored?.messages).toEqual({ [HOME]: rig.bot.sends(HOME)[0]?.messageId });
  });

  it('sends to a chat only the levels and sources it takes', async () => {
    const rig = await withGroup({ level: 'critical', sources: ['uptime'] });
    await rig.router.route(makeEvent({ source: 'uptime', key: 'uptime.api-prod', severity: 'critical', title: 'api-prod is down' }));
    await rig.router.route(makeEvent({ source: 'probe', key: 'probe.runpod/main.auth', severity: 'critical', title: 'runpod key refused' }));
    await rig.router.route(makeEvent({ source: 'uptime', key: 'uptime.www', severity: 'warning', title: 'www is slow' }));
    expect(rig.bot.sends(GROUP).map(textOf)).toEqual(['🔴 <b>CRITICAL</b>  #uptime\n<b>api-prod is down</b>\n\nMute key: <code>uptime.api-prod</code>']);
    expect(rig.bot.sends(HOME)).toHaveLength(3);
  });

  it('sends nothing to a chat that joined and stays off', async () => {
    const rig = routerRig(db);
    await rig.chats.join(GROUP, 'new group');
    const result = await rig.router.route(makeEvent({ severity: 'critical' }));
    expect(result.delivered).toEqual([HOME]);
  });

  it('holds back a muted key until the mute ends', async () => {
    const rig = routerRig(db);
    await rig.mutes.add('probe.vast/*', new Date(rig.clock.now() + HOUR_MS), 42);
    const muted = await rig.router.route(makeEvent());
    expect(muted).toMatchObject({ muted: true, delivered: [] });
    expect((await rig.events.get(muted.eventId))?.routing.muted).toBe(true);
    await rig.clock.advance(HOUR_MS);
    expect(await rig.router.route(makeEvent())).toMatchObject({ muted: false, delivered: [HOME] });
  });

  it('holds back info and warning inside quiet hours and sends critical', async () => {
    // Quiet from 22:00 to 07:00 in Berlin; 22:30 UTC is 23:30 there.
    const rig = await withGroup({ level: 'info', quietFrom: 22, quietTo: 7 }, { timezone: 'Europe/Berlin' });
    rig.clock.set('2026-12-13T22:30:00Z');
    const warning = await rig.router.route(makeEvent({ key: 'probe.a', severity: 'warning' }));
    const critical = await rig.router.route(makeEvent({ key: 'probe.b', severity: 'critical' }));
    expect(warning.delivered).toEqual([HOME]);
    expect((await rig.events.get(warning.eventId))?.routing.quiet).toEqual([GROUP]);
    expect(critical.delivered).toEqual([HOME, GROUP]);
  });

  it('replies to the firing message with the fault time and edits it to resolved with its text kept', async () => {
    const rig = routerRig(db);
    const firing = await rig.router.route(makeEvent({ severity: 'critical', body: '12.00 USD left' }));
    const messageId = rig.bot.sends(HOME)[0]?.messageId;
    await rig.clock.advance(6 * 60_000);
    const resolved = await rig.router.route(makeEvent({ state: 'resolved', severity: 'info', title: 'vast: balance back above 20' }));
    expect(resolved.delivered).toEqual([HOME]);
    const reply = rig.bot.sends(HOME)[1];
    expect(reply?.params.reply_parameters).toEqual({ message_id: messageId, allow_sending_without_reply: true });
    expect(textOf(reply)).toBe(['✅ <b>RESOLVED</b>  #billing', '<b>vast: balance back above 20</b>', '', 'Down for 6 min, 12:00 to 12:06 UTC.'].join('\n'));
    const [edit] = rig.bot.edits();
    expect(edit?.params.message_id).toBe(messageId);
    expect(textOf(edit)).toBe(
      ['✅ <b>RESOLVED</b>  #billing', '<b>vast: balance below 20</b>', '', '12.00 USD left', '', 'Mute key: <code>probe.vast/main.balance</code>', '', '<i>Was critical, resolved 12:06 UTC after 6 min.</i>'].join('\n'),
    );
    expect((await rig.events.get(firing.eventId))?.resolvedAt).toEqual(rig.clock.date());
  });

  it('lets the next fault alert at once after a resolved event', async () => {
    const rig = routerRig(db);
    await rig.router.route(makeEvent());
    await rig.router.route(makeEvent({ state: 'resolved', title: 'ok again' }));
    expect((await rig.router.route(makeEvent())).held).toBe(false);
  });

  it('holds a repeat inside the window and passes a higher severity', async () => {
    const rig = routerRig(db);
    await rig.router.route(makeEvent({ severity: 'warning' }));
    expect((await rig.router.route(makeEvent({ severity: 'warning' }))).held).toBe(true);
    expect((await rig.router.route(makeEvent({ severity: 'critical' }))).held).toBe(false);
    expect(rig.bot.sends(HOME)).toHaveLength(2);
  });

  it('stores a mail once and reports the repeat as a duplicate', async () => {
    const rig = routerRig(db);
    const mail = { from: 'alertmanager@example.com', subject: '[FIRING:1] HighErrorRate', messageId: '<a1@example.com>' };
    const first = await rig.router.route(makeEvent({ source: 'mail', key: 'mail.high-error-rate', severity: 'info', mail }));
    const second = await rig.router.route(makeEvent({ source: 'mail', key: 'mail.high-error-rate', severity: 'info', mail }));
    expect(second).toEqual({ eventId: first.eventId, delivered: [], dropped: false, muted: false, held: false, duplicate: true });
    expect(rig.bot.sends(HOME)).toHaveLength(1);
    // A mail that no rule matches is warning, whatever severity the source gave.
    expect((await rig.events.get(first.eventId))?.event.severity).toBe('warning');
  });

  it('drops an event that a rule drops and records it', async () => {
    const rig = routerRig(db, { rules: [{ source: 'probe', key: 'probe.vast/*', drop: true }] });
    const result = await rig.router.route(makeEvent());
    expect(result).toMatchObject({ dropped: true, delivered: [] });
    expect((await rig.events.get(result.eventId))?.routing.dropped).toBe(true);
    expect(rig.bot.calls).toEqual([]);
  });

  it('folds 25 events of one run into 11 messages under the limit', async () => {
    const rig = routerRig(db);
    const events = Array.from({ length: 25 }, (_, i) => makeEvent({ key: `probe.s${i}`, title: `supplier ${i} failed`, body: 'x&<'.repeat(400) }));
    const results = await rig.router.routeMany(events);
    const sends = rig.bot.sends(HOME);
    expect(sends).toHaveLength(FOLD_AFTER + 1);
    for (const s of sends) expect(textOf(s).length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(textOf(sends[FOLD_AFTER]).split('\n').slice(0, 4)).toEqual([`🟠 <b>${events.length - FOLD_AFTER} more events</b>`, '', '<b>WARNING</b>', '#billing supplier 10 failed']);
    expect((await rig.events.get(results[24]?.eventId ?? ''))?.routing.folded).toEqual([HOME]);
  });

  it('undoes an event that reaches no chat, so a retry sends it', async () => {
    const rig = routerRig(db);
    rig.bot.failing.add(HOME);
    await expect(rig.router.route(makeEvent())).rejects.toMatchObject({ code: 'ops.status.deliver' });
    expect(await rig.events.ofKey(makeEvent().key)).toEqual([]);
    rig.bot.failing.delete(HOME);
    expect(await rig.router.route(makeEvent())).toMatchObject({ held: false, delivered: [HOME] });
  });
});

/** Holds the first `sendMessage` of `bot` until `release()`, so a resolve runs while the firing send waits. */
function holdFirstSend(bot: FakeBotApi): { fetch: FetchLike; sending: Promise<void>; release: () => void } {
  let started: () => void = () => undefined;
  let release: () => void = () => undefined;
  const sending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  const fetch: FetchLike = async (url, init) => {
    if (!held && url.endsWith('/sendMessage')) {
      held = true;
      started();
      await open;
    }
    return bot.fetch(url, init);
  };
  return { fetch, sending, release };
}

/** Two replicas on one database and one Bot API: the first sends the firing alert, the second takes the resolve. */
function replicas(): { bot: FakeBotApi; held: ReturnType<typeof holdFirstSend>; firing: RouterRig; resolving: RouterRig } {
  const bot = new FakeBotApi();
  const held = holdFirstSend(bot);
  const firing = routerRig(db, {}, { bot, fetch: held.fetch });
  return { bot, held, firing, resolving: routerRig(db, {}, { bot, clock: firing.clock }) };
}

const RESOLVED = { state: 'resolved', severity: 'info', title: 'vast: balance back above 20' } as const;

describe('StatusRouter resolve during the firing send', () => {
  it('edits the alert and replies once the firing send stores its message id', async () => {
    const { bot, held, firing, resolving } = replicas();
    const sent = firing.router.route(makeEvent({ severity: 'critical', body: '12.00 USD left' }));
    await held.sending;
    await firing.clock.advance(6 * 60_000);
    const resolved = await resolving.router.route(makeEvent(RESOLVED));
    expect(resolved.delivered).toEqual([]);
    held.release();
    expect((await sent).delivered).toEqual([HOME]);

    const [alert, reply] = bot.sends(HOME);
    expect(reply?.params.reply_parameters).toEqual({ message_id: alert?.messageId, allow_sending_without_reply: true });
    expect(textOf(reply)).toBe(['✅ <b>RESOLVED</b>  #billing', '<b>vast: balance back above 20</b>', '', 'Down for 6 min, 12:00 to 12:06 UTC.'].join('\n'));
    const [edit] = bot.edits();
    expect(edit?.params.message_id).toBe(alert?.messageId);
    expect(textOf(edit).split('\n\n').at(-1)).toBe('<i>Was critical, resolved 12:06 UTC after 6 min.</i>');
    const row = await firing.events.get(resolved.eventId);
    expect({ chats: row?.routing.chats, messages: row?.messages }).toEqual({ chats: [HOME], messages: { [HOME]: reply?.messageId } });
  });

  it('keeps a firing row that the resolve closed when its send fails, so no retry sends it', async () => {
    const { bot, held, firing, resolving } = replicas();
    const sent = firing.router.route(makeEvent({ severity: 'critical' }));
    await held.sending;
    await resolving.router.route(makeEvent(RESOLVED));
    bot.failing.add(HOME);
    held.release();
    expect(await sent).toMatchObject({ delivered: [] });
    const rows = await firing.events.ofKey(makeEvent().key);
    expect(rows.map((r) => `${r.event.state} ${r.resolvedAt === null ? 'open' : 'closed'}`).sort()).toEqual(['firing closed', 'resolved open']);
    expect(bot.sends(HOME)).toHaveLength(1);
  });
});

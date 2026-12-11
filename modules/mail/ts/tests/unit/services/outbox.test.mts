import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { MAIL, type OutboxRow } from '../../../src/index.mts';
import { type MailTestApp, mailTestApp } from '../../support/app.mts';

const MINUTE = 60_000;
const DAY = 86_400_000;
const T0 = new Date('2026-11-13T09:00:00.000Z');

let t: MailTestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

function unreachable(): LaunchwrightError {
  return new LaunchwrightError('mail.transport.unreachable', 'no answer', { context: { retryable: true } });
}

async function setup() {
  t = await mailTestApp();
  const outbox = t.app.get(MAIL).outbox;
  let minted = 0;
  outbox.define('invite', (row: OutboxRow) => {
    minted += 1;
    return { to: row.recipient, subject: 'Your invite', text: `token-${minted}` };
  });
  return { outbox, fake: t.fake, minted: () => minted };
}

describe('MailOutbox', () => {
  it('builds the message at send time and marks the row sent', async () => {
    const { outbox, fake, minted } = await setup();
    const id = await outbox.enqueue('invite', { inviteId: 'i1' }, { recipient: 'ada@example.com', at: T0 });
    expect(minted()).toBe(0);
    expect(await outbox.runDue(T0)).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(fake.last().message.text).toBe('token-1');
    expect(await outbox.get(id!)).toMatchObject({ state: 'sent', sentAt: T0, messageId: 'fake-1', driver: 'fake', attempts: 0 });
  });

  it('waits 1, 5, 15 and 60 minutes, then fails the row', async () => {
    const { outbox, fake } = await setup();
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    let now = T0;
    const waits: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      fake.failNext(unreachable());
      expect(await outbox.runDue(now)).toEqual({ sent: 0, retried: 1, failed: 0 });
      const row = (await outbox.get(id))!;
      waits.push((row.availableAt.getTime() - now.getTime()) / MINUTE);
      now = row.availableAt;
    }
    expect(waits).toEqual([1, 5, 15, 60]);
    fake.failNext(unreachable());
    expect(await outbox.runDue(now)).toEqual({ sent: 0, retried: 0, failed: 1 });
    expect(await outbox.get(id)).toMatchObject({ state: 'failed', attempts: 5, lastError: 'mail.transport.unreachable' });
  });

  it('repeats the last wait of the backoff until maxAttempts', async () => {
    t = await mailTestApp({ outbox: { backoffMs: [MINUTE], maxAttempts: 3 } });
    const outbox = t.app.get(MAIL).outbox;
    outbox.define('invite', (row: OutboxRow) => ({ to: row.recipient, subject: 'Your invite', text: 'hi' }));
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    let now = T0;
    for (let i = 0; i < 2; i += 1) {
      t.fake.failNext(unreachable());
      expect(await outbox.runDue(now)).toEqual({ sent: 0, retried: 1, failed: 0 });
      const row = (await outbox.get(id))!;
      expect(row.availableAt.getTime() - now.getTime()).toBe(MINUTE);
      now = row.availableAt;
    }
    t.fake.failNext(unreachable());
    expect(await outbox.runDue(now)).toEqual({ sent: 0, retried: 0, failed: 1 });
    expect(await outbox.get(id)).toMatchObject({ state: 'failed', attempts: 3 });
  });

  it('sends the retry of a row with the idempotency key of the row', async () => {
    const { outbox, fake } = await setup();
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    fake.failNext(unreachable());
    await outbox.runDue(T0);
    expect(await outbox.runDue(new Date(T0.getTime() + MINUTE))).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(fake.last().message.idempotencyKey).toBe(`mail-outbox-${id}-0`);
  });

  it('keeps one key across the automatic retries after a resend', async () => {
    const { outbox, fake } = await setup();
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    await outbox.runDue(T0);
    await outbox.resend(id, { now: T0 });
    fake.failNext(unreachable());
    expect(await outbox.runDue(T0)).toEqual({ sent: 0, retried: 1, failed: 0 });
    expect(await outbox.runDue(new Date(T0.getTime() + MINUTE))).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(fake.sent.map((s) => s.message.idempotencyKey)).toEqual([`mail-outbox-${id}-0`, `mail-outbox-${id}-1`]);
  });

  it('sends a new mail with a new key when a sent row is sent again', async () => {
    const { outbox, fake } = await setup();
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    await outbox.runDue(T0);
    expect(await outbox.resend(id, { now: T0 })).toMatchObject({ state: 'pending', generation: 1 });
    expect(await outbox.runDue(T0)).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(fake.sent.map((s) => s.messageId)).toEqual(['fake-1', 'fake-2']);
    expect(await outbox.get(id)).toMatchObject({ state: 'sent', messageId: 'fake-2' });
  });

  it('makes a new attempt with a new key when a failed row is sent again', async () => {
    const { outbox, fake } = await setup();
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    fake.failNext(new LaunchwrightError('mail.transport.rejected', 'refused', { context: { retryable: false } }));
    expect(await outbox.runDue(T0)).toEqual({ sent: 0, retried: 0, failed: 1 });
    await outbox.resend(id, { now: T0 });
    expect(await outbox.runDue(T0)).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(fake.last().message.idempotencyKey).toBe(`mail-outbox-${id}-1`);
  });

  it('sends nothing before the retry time', async () => {
    const { outbox, fake } = await setup();
    await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 });
    fake.failNext(unreachable());
    await outbox.runDue(T0);
    expect(await outbox.runDue(new Date(T0.getTime() + MINUTE - 1))).toEqual({ sent: 0, retried: 0, failed: 0 });
  });

  it('fails a suppressed recipient at once', async () => {
    const { outbox } = await setup();
    await t!.app.get(MAIL).suppressions.add('ada@example.com', 'bounce');
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    expect(await outbox.runDue(T0)).toEqual({ sent: 0, retried: 0, failed: 1 });
    expect(await outbox.get(id)).toMatchObject({ state: 'failed', attempts: 1, lastError: 'mail.recipient.suppressed' });
  });

  it('sends a failed row again after a resend', async () => {
    const { outbox, fake } = await setup();
    await t!.app.get(MAIL).suppressions.add('ada@example.com', 'bounce');
    const id = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    await outbox.runDue(T0);
    await t!.app.get(MAIL).suppressions.remove('ada@example.com');
    const later = new Date(T0.getTime() + 10 * MINUTE);
    expect(await outbox.resend(id, { now: later })).toMatchObject({ state: 'pending', attempts: 0, lastError: null });
    expect(await outbox.runDue(later)).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(fake.sent).toHaveLength(1);
  });

  it('adds one row for one dedupe key', async () => {
    const { outbox } = await setup();
    const first = await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', dedupeKey: 'invite:i1' });
    const second = await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', dedupeKey: 'invite:i1' });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect((await outbox.list()).total).toBe(1);
  });

  it('stores the user that the caller names on the row', async () => {
    const { outbox } = await setup();
    const named = await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', userId: 'user-ada' });
    const plain = await outbox.enqueue('invite', {}, { recipient: 'bob@example.com' });
    expect(await outbox.get(named!)).toMatchObject({ userId: 'user-ada', tenantId: null });
    expect(await outbox.get(plain!)).toMatchObject({ userId: null });
  });

  it('refuses a kind without a build hook', async () => {
    const { outbox } = await setup();
    await expect(outbox.enqueue('unknown', {}, { recipient: 'ada@example.com' })).rejects.toMatchObject({ code: 'mail.outbox.kind.unknown' });
  });

  it('purges the sent and failed rows past the retention and keeps the pending rows', async () => {
    const { outbox, fake } = await setup();
    // The run sends the older row first, so the failure lands on `failed`.
    const failed = (await outbox.enqueue('invite', {}, { recipient: 'bob@example.com', at: T0 }))!;
    const sent = (await outbox.enqueue('invite', {}, { recipient: 'ada@example.com', at: T0 }))!;
    fake.failNext(new LaunchwrightError('mail.message.invalid', 'no subject'));
    expect(await outbox.runDue(T0)).toEqual({ sent: 1, retried: 0, failed: 1 });
    const pending = (await outbox.enqueue('invite', {}, { recipient: 'cy@example.com', at: new Date(T0.getTime() + MINUTE) }))!;
    const changed = [(await outbox.get(sent))!, (await outbox.get(failed))!].map((r) => r.updatedAt.getTime());
    const retention = outbox.settings.retentionDays * DAY;
    // A row exactly at the edge of the retention stays.
    expect(await outbox.purge(new Date(Math.min(...changed) + retention))).toBe(0);
    expect(await outbox.purge(new Date(Math.max(...changed) + retention + 1))).toBe(2);
    expect([await outbox.get(sent), await outbox.get(failed)]).toEqual([undefined, undefined]);
    expect(await outbox.get(pending)).toMatchObject({ state: 'pending' });
  });

});

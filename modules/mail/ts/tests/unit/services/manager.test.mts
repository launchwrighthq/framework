import { DB, withTx } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { type FailedMail, MAIL, type SentMail } from '../../../src/index.mts';
import { type MailTestApp, mailTestApp } from '../../support/app.mts';

let t: MailTestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function failure(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('MailManager.send', () => {
  it('drops suppressed cc and bcc addresses and sends to the rest', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    await mail.suppressions.add('cc@example.com', 'bounce');
    await mail.send({ to: 'ada@example.com', cc: ['cc@example.com', 'ok@example.com'], bcc: 'cc@example.com', subject: 'Hi', text: 'x' });
    const m = t.fake.last().message;
    expect(m.cc.map((a) => a.email)).toEqual(['ok@example.com']);
    expect(m.bcc).toEqual([]);
  });

  it('refuses a message whose every To address is suppressed', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    await mail.suppressions.add('ada@example.com', 'complaint');
    const err = await failure(mail.send({ to: 'Ada <ADA@example.com>', subject: 'Hi', text: 'x' }));
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'mail.recipient.suppressed', context: { retryable: false } });
    expect(t.fake.sent).toHaveLength(0);
  });

  it('sends a transactional message to an unsubscribed address', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    await mail.suppressions.add('ada@example.com', 'unsubscribe');
    await mail.send({ to: 'ada@example.com', subject: 'Your code', text: '123456' });
    expect(t.fake.sent).toHaveLength(1);
    const err = await failure(mail.send({ to: 'ada@example.com', subject: 'News', text: 'x', unsubscribe: { url: 'https://app.example.com/v1/unsubscribe/t1' } }));
    expect(err).toMatchObject({ code: 'mail.recipient.suppressed' });
  });

  it('skips the check when config mail.suppressions.enabled is false', async () => {
    t = await mailTestApp({ suppressions: { enabled: false } });
    const mail = t.app.get(MAIL);
    await mail.suppressions.add('ada@example.com', 'bounce');
    await mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' });
    expect(t.fake.sent).toHaveLength(1);
  });

  it('sets List-Unsubscribe and List-Unsubscribe-Post for a bulk message', async () => {
    t = await mailTestApp();
    const url = 'https://app.example.com/v1/unsubscribe/t1';
    await t.app.get(MAIL).send({ to: 'ada@example.com', subject: 'News', text: 'x', unsubscribe: { url } });
    expect(t.fake.last().message.headers).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    await t.app.get(MAIL).send({ to: 'ada@example.com', subject: 'News', text: 'x', unsubscribe: { url, oneClick: false } });
    expect(t.fake.last().message.headers).toEqual({ 'List-Unsubscribe': `<${url}>` });
  });

  it('refuses an unsubscribe link that is not https', async () => {
    t = await mailTestApp();
    const err = await failure(t.app.get(MAIL).send({ to: 'ada@example.com', subject: 'News', text: 'x', unsubscribe: { url: 'http://app.example.com/u' } }));
    expect(err).toMatchObject({ code: 'mail.message.invalid', context: { field: 'unsubscribe.url' } });
  });

  it('runs each onSent hook after the send and keeps the send when a hook throws', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    const seen: SentMail[] = [];
    mail.onSent(() => {
      throw new Error('hook down');
    });
    mail.onSent((s) => void seen.push(s));
    const r = await mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ result: r, message: { subject: 'Hi' } });
  });
});

describe('MailManager.send with a transaction', () => {
  // Rolling back the caller's transaction proves that the check and the hook used it.
  it('gives the tx of send to the suppression check and to each onSent hook', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    const seen: SentMail[] = [];
    mail.onSent(async (s) => {
      seen.push(s);
      if (s.tx) await mail.suppressions.add('ada@example.com', 'manual', { tx: s.tx });
    });
    const rollback = new Error('rollback');
    const err = await failure(
      t.app.get(DB).transaction(async (tx) => {
        await mail.suppressions.add('blocked@example.com', 'bounce', { tx });
        expect(await failure(mail.send({ to: 'blocked@example.com', subject: 'Hi', text: 'x' }, undefined, { tx }))).toMatchObject({ code: 'mail.recipient.suppressed' });
        await mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' }, undefined, { tx });
        expect(seen[0]?.tx).toBe(tx);
        expect(await withTx(mail.suppressions, tx).get('ada@example.com')).toMatchObject({ reason: 'manual' });
        throw rollback;
      }),
    );
    expect(err).toBe(rollback);
    expect(await mail.suppressions.get('ada@example.com')).toBeUndefined();
  });

  it('gives a hook no tx when send has none', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    const seen: SentMail[] = [];
    mail.onSent((s) => void seen.push(s));
    await mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' });
    expect(Object.keys(seen[0] ?? {}).sort()).toEqual(['message', 'result']);
  });
});

describe('MailManager.onFailed', () => {
  it('runs each onFailed hook with the code and status, then throws the transport error', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    const failed: FailedMail[] = [];
    const sent: SentMail[] = [];
    mail.onFailed(() => {
      throw new Error('hook down');
    });
    mail.onFailed((f) => void failed.push(f));
    mail.onSent((s) => void sent.push(s));
    const refusal = new LaunchwrightError('mail.transport.rejected', 'smtp mx.example.com:25: SMTP 550', { context: { driver: 'fake', status: 550, retryable: false } });
    t.fake.failNext(refusal);
    const err = await failure(mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' }));
    expect(err).toBe(refusal);
    expect(failed).toEqual([{ message: { to: 'ada@example.com', subject: 'Hi', text: 'x' }, error: refusal, code: 'mail.transport.rejected', status: 550 }]);
    expect(sent).toEqual([]);
  });

  it('gives an error without a code no code and no status', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    const failed: FailedMail[] = [];
    mail.onFailed((f) => void failed.push(f));
    const crash = new Error('socket closed');
    t.fake.failNext(crash);
    expect(await failure(mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' }))).toBe(crash);
    expect(failed).toEqual([{ message: { to: 'ada@example.com', subject: 'Hi', text: 'x' }, error: crash }]);
  });

  it('runs no onFailed hook for a suppressed message', async () => {
    t = await mailTestApp();
    const mail = t.app.get(MAIL);
    const failed: FailedMail[] = [];
    mail.onFailed((f) => void failed.push(f));
    await mail.suppressions.add('ada@example.com', 'bounce');
    expect(await failure(mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'x' }))).toMatchObject({ code: 'mail.recipient.suppressed' });
    expect(failed).toEqual([]);
  });
});

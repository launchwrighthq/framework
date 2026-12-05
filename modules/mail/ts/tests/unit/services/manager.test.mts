import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { MAIL, type SentMail } from '../../../src/index.mts';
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

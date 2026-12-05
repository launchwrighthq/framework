import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MailInbound, resendVerifier } from '../../../src/index.mts';
import { fixture } from '../../support/emulators.mts';

const MAILGUN = fixture('inbound/mailgun.json');
const RESEND = fixture('inbound/resend.json');
const RAPIDMAIL = fixture('inbound/rapidmail.json');

const NOW = new Date('2026-11-11T09:00:30.000Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);
const MAILGUN_KEY = 'mailgun-webhook-signing-key';
// The example secret of the Svix docs ("Verifying webhooks manually").
const SVIX_SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';

function inbound(): MailInbound {
  return new MailInbound(
    {
      mailgun: { signingKey: MAILGUN_KEY, toleranceSeconds: 300 },
      resend: { secret: SVIX_SECRET, toleranceSeconds: 300 },
      rapidmail: { secret: RAPIDMAIL.secret, toleranceSeconds: 300 },
    },
    () => NOW,
  );
}

async function failure(promise: Promise<unknown>): Promise<any> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

function mailgunBody(eventData: unknown, timestamp = String(NOW_S), key = MAILGUN_KEY): string {
  const token = 'a8ce0edb2dd8301dee6c2405235584e45aa91d1e9f979f3de0';
  const signature = createHmac('sha256', key).update(timestamp + token).digest('hex');
  return JSON.stringify({ signature: { timestamp, token, signature }, 'event-data': eventData });
}

function svixHeaders(body: string, id = 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W', timestamp = String(NOW_S), secret = SVIX_SECRET) {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const sig = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,wrongsignatureAAAA= v1,${sig}` };
}

function rapidmailHeaders(body: string, t = String(NOW_S), secret = RAPIDMAIL.secret as string) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return { 'Rapidmail-Event': 'email.delivered', 'Rapidmail-Delivery': 'wd_1', 'Rapidmail-Signature': `t=${t},v1=${v1}` };
}

describe('mailgun webhooks', () => {
  it('normalizes delivered, permanent failure, opened, clicked and complained', async () => {
    const m = inbound();
    const id = '20261111090000.1.4F2A9C3E5B7D1E0F@mg.example.com';
    expect(await m.verify('mailgun', mailgunBody(MAILGUN.delivered), {})).toEqual([
      expect.objectContaining({ type: 'delivered', messageId: id, at: new Date(1794387600123.456), driver: 'mailgun', recipient: 'ada@example.com', eventId: 'Ase7i2zsRYeDXztHGENqRA' }),
    ]);
    expect(await m.verify('mailgun', mailgunBody(MAILGUN.failedPermanent), {})).toEqual([
      expect.objectContaining({ type: 'bounced', messageId: id, recipient: 'nobody@example.com', reason: '5.1.1 The email account that you tried to reach does not exist.' }),
    ]);
    expect((await m.verify('mailgun', mailgunBody(MAILGUN.opened), {}))[0]?.type).toBe('opened');
    expect((await m.verify('mailgun', mailgunBody(MAILGUN.clicked), {}))[0]).toMatchObject({ type: 'clicked', url: 'https://app.example.com/welcome?ref=mail' });
    expect((await m.verify('mailgun', mailgunBody(MAILGUN.complained), {}))[0]?.type).toBe('complained');
  });

  it('gives no event for a temporary failure or an accepted event', async () => {
    expect(await inbound().verify('mailgun', mailgunBody(MAILGUN.failedTemporary), {})).toEqual([]);
    expect(await inbound().verify('mailgun', mailgunBody(MAILGUN.accepted), {})).toEqual([]);
  });

  it('refuses a wrong key, a missing signature and an old timestamp', async () => {
    expect(await failure(inbound().verify('mailgun', mailgunBody(MAILGUN.delivered, String(NOW_S), 'other-key'), {}))).toMatchObject({ code: 'mail.inbound.signature' });
    expect(await failure(inbound().verify('mailgun', JSON.stringify({ 'event-data': MAILGUN.delivered }), {}))).toMatchObject({ code: 'mail.inbound.signature' });
    expect(await failure(inbound().verify('mailgun', mailgunBody(MAILGUN.delivered, String(NOW_S - 301)), {}))).toMatchObject({ code: 'mail.inbound.expired' });
    expect(await failure(inbound().verify('mailgun', 'not json', {}))).toMatchObject({ code: 'mail.inbound.payload' });
  });
});

describe('resend webhooks (Svix)', () => {
  it('matches the example of the Svix docs', async () => {
    const verify = resendVerifier({ secret: SVIX_SECRET, toleranceSeconds: 0 });
    const body = '{"test": 2432232314}';
    const headers = { 'svix-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek', 'svix-timestamp': '1614265330', 'svix-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' };
    expect(await verify(Buffer.from(body), headers, NOW)).toEqual([]);
  });

  it('normalizes delivered, bounced and clicked, and drops other types', async () => {
    const m = inbound();
    for (const [name, type] of [
      ['delivered', 'delivered'],
      ['bounced', 'bounced'],
      ['clicked', 'clicked'],
    ] as const) {
      const body = JSON.stringify(RESEND[name]);
      const [event] = await m.verify('resend', body, svixHeaders(body));
      expect(event).toMatchObject({ type, messageId: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794', driver: 'resend', eventId: 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W' });
    }
    const bounced = JSON.stringify(RESEND.bounced);
    expect((await m.verify('resend', bounced, svixHeaders(bounced)))[0]).toMatchObject({
      recipient: 'nobody@example.com',
      reason: "The recipient's email address does not exist.",
      at: new Date('2026-11-11T09:00:06.000Z'),
    });
    const sent = JSON.stringify(RESEND.sent);
    expect(await m.verify('resend', sent, svixHeaders(sent))).toEqual([]);
  });

  it('refuses a re-serialised body, a missing header and an old timestamp', async () => {
    const raw = JSON.stringify(RESEND.delivered, null, 2);
    const headers = svixHeaders(raw);
    expect(await inbound().verify('resend', Buffer.from(raw), new Headers(headers))).toHaveLength(1);
    expect(await failure(inbound().verify('resend', JSON.stringify(JSON.parse(raw)), headers))).toMatchObject({ code: 'mail.inbound.signature' });
    expect(await failure(inbound().verify('resend', raw, { 'svix-id': 'x', 'svix-timestamp': String(NOW_S) }))).toMatchObject({ code: 'mail.inbound.signature' });
    const old = svixHeaders(raw, 'msg_1', String(NOW_S - 600));
    expect(await failure(inbound().verify('resend', raw, old))).toMatchObject({ code: 'mail.inbound.expired' });
  });
});

describe('rapidmail webhooks (Rapidmail-Signature)', () => {
  it('normalizes delivered, bounced and clicked, and drops ping', async () => {
    const m = inbound();
    const delivered = JSON.stringify(RAPIDMAIL.delivered);
    expect(await m.verify('rapidmail', delivered, rapidmailHeaders(delivered))).toEqual([
      expect.objectContaining({
        type: 'delivered',
        messageId: 'em_7Hq2XkP9mR4sT1vW3yZ5',
        at: new Date('2026-11-11T09:00:04.000Z'),
        driver: 'rapidmail',
        recipient: 'jan@example.com',
        eventId: 'wd_3Jk8LmN2pQ4rS6tU8vW0',
      }),
    ]);
    const bounced = JSON.stringify(RAPIDMAIL.bounced);
    expect((await m.verify('rapidmail', bounced, rapidmailHeaders(bounced)))[0]).toMatchObject({ type: 'bounced', reason: '550 5.1.1 user unknown' });
    const clicked = JSON.stringify(RAPIDMAIL.clicked);
    expect((await m.verify('rapidmail', clicked, rapidmailHeaders(clicked)))[0]).toMatchObject({ type: 'clicked', url: 'https://example.com/orders/42' });
    const ping = JSON.stringify(RAPIDMAIL.ping);
    expect(await m.verify('rapidmail', ping, rapidmailHeaders(ping))).toEqual([]);
  });

  it('refuses a re-serialised body, a wrong secret and an old t', async () => {
    const raw = JSON.stringify(RAPIDMAIL.delivered, null, 1);
    expect(await inbound().verify('rapidmail', raw, rapidmailHeaders(raw))).toHaveLength(1);
    expect(await failure(inbound().verify('rapidmail', JSON.stringify(JSON.parse(raw)), rapidmailHeaders(raw)))).toMatchObject({ code: 'mail.inbound.signature' });
    expect(await failure(inbound().verify('rapidmail', raw, rapidmailHeaders(raw, String(NOW_S), 'whsec_other')))).toMatchObject({ code: 'mail.inbound.signature' });
    expect(await failure(inbound().verify('rapidmail', raw, rapidmailHeaders(raw, String(NOW_S - 301))))).toMatchObject({ code: 'mail.inbound.expired' });
    expect(await failure(inbound().verify('rapidmail', raw, {}))).toMatchObject({ code: 'mail.inbound.signature' });
  });
});

describe('MailInbound', () => {
  it('refuses a provider without a secret, and a parsed body', async () => {
    const m = new MailInbound({}, () => NOW);
    expect(await failure(m.verify('mailgun', '{}', {}))).toMatchObject({ code: 'mail.inbound.unconfigured', context: { key: 'mail.inbound.mailgun' } });
    expect(await failure(inbound().verify('rapidmail', { event: 'x' } as unknown as string, {}))).toMatchObject({ code: 'mail.inbound.payload' });
  });

  it('takes a project verifier with extend()', async () => {
    const m = new MailInbound({}, () => NOW).extend('postmark', (raw) => [
      { type: 'delivered', messageId: Buffer.from(raw).toString(), at: NOW, driver: 'postmark' },
    ]);
    expect(m.drivers()).toEqual(['postmark']);
    expect(await m.verify('postmark', 'pm-1', {})).toEqual([{ type: 'delivered', messageId: 'pm-1', at: NOW, driver: 'postmark' }]);
  });
});

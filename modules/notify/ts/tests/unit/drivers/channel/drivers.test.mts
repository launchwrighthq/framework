import { createHash } from 'node:crypto';
import { createContainer } from '@launchwrighthq/kernel';
import { type FakeTransport, MailManager, mailConfig } from '@launchwrighthq/mail';
import { describe, expect, it } from 'vitest';
import {
  type ChannelMessage,
  type ChannelRecipient,
  DiscordChannel,
  EmailChannel,
  ExpoChannel,
  retryAfterMs,
  SlackChannel,
  SmsChannel,
  TelegramChannel,
  WebPushChannel,
} from '../../../../src/index.mts';
import { pushKeys, recorded } from '../../../support/recorded.mts';

const to = (address: string): ChannelRecipient => ({ userId: 'u-1', tenantId: null, address, locale: 'en' });
const msg = (over: Partial<ChannelMessage> = {}): ChannelMessage => ({ id: '00000000-0000-7000-8000-000000000001', type: 'billing.paid', text: 'Paid', ...over });
const json = (body: string) => JSON.parse(body) as Record<string, unknown>;

describe('telegram', () => {
  const make = () => {
    const r = recorded('telegram');
    return { r, ch: new TelegramChannel({ botToken: '123456:ABC-secret' }, { fetch: r.fetch }) };
  };

  it('posts sendMessage with a numeric chat id, plain text, and one URL button', async () => {
    const { r, ch } = make();
    expect(await ch.send(to('123456789'), msg({ title: 'Invoice', action: { label: 'Open', url: 'https://example.com/i/1' } }))).toEqual({ ok: true, id: '4211' });
    const req = r.requests[0]!;
    expect(req.url).toBe('https://api.telegram.org/bot123456:ABC-secret/sendMessage');
    expect(json(req.body)).toMatchObject({
      chat_id: 123456789,
      text: 'Invoice\n\nPaid',
      reply_markup: { inline_keyboard: [[{ text: 'Open', url: 'https://example.com/i/1' }]] },
      link_preview_options: { is_disabled: true },
    });
    expect(json(req.body)).not.toHaveProperty('parse_mode');
  });

  it('sends html with parse_mode HTML', async () => {
    const { r, ch } = make();
    await ch.send(to('@news_channel'), msg({ html: '<b>Paid</b>' }));
    expect(json(r.requests[0]!.body)).toMatchObject({ chat_id: '@news_channel', text: '<b>Paid</b>', parse_mode: 'HTML' });
  });

  it('turns retry_after into milliseconds', async () => {
    const { r, ch } = make();
    r.next('rateLimit');
    expect(await ch.send(to('1'), msg())).toEqual({ retry: 7000, reason: 'HTTP 429' });
  });

  it('marks a blocked bot and a lost chat as gone, and never puts the token in the reason', async () => {
    const { r, ch } = make();
    r.next('blocked');
    r.next('chatNotFound');
    const a = await ch.send(to('1'), msg());
    const b = await ch.send(to('1'), msg());
    expect(a).toMatchObject({ gone: true });
    expect(b).toMatchObject({ gone: true });
    expect(JSON.stringify([a, b])).not.toContain('secret');
  });

  it('cuts plain text at 4096 characters', async () => {
    const { r, ch } = make();
    await ch.send(to('1'), msg({ text: 'x'.repeat(5000) }));
    expect((json(r.requests[0]!.body).text as string).length).toBe(4096);
  });

  it('sends media with sendPhoto, sendVideo or sendAnimation and the text as the caption', async () => {
    const { r, ch } = make();
    const url = 'https://example.com/a.jpg';
    await ch.send(to('1'), msg({ html: '<b>Paid</b>', media: { kind: 'photo', url }, action: { label: 'Open', url: 'https://example.com' } }));
    await ch.send(to('1'), msg({ title: 'Invoice', media: { kind: 'video', fileId: 'file-1' } }));
    await ch.send(to('1'), msg({ media: { kind: 'animation', fileId: 'file-2' } }));
    expect(r.requests.map((q) => q.url.split('/').at(-1))).toEqual(['sendPhoto', 'sendVideo', 'sendAnimation']);
    const [photo, video, animation] = r.requests.map((q) => json(q.body));
    expect(photo).toEqual({ chat_id: 1, photo: url, caption: '<b>Paid</b>', parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Open', url: 'https://example.com' }]] } });
    expect(video).toEqual({ chat_id: 1, video: 'file-1', caption: 'Invoice\n\nPaid' });
    expect(animation).toEqual({ chat_id: 1, animation: 'file-2', caption: 'Paid' });
  });

  it('keeps a text that is too long for a caption, with a preview of the URL or a named error for a file id', async () => {
    const { r, ch } = make();
    const url = 'https://example.com/a.jpg';
    const text = 'x'.repeat(1025);
    expect(await ch.send(to('1'), msg({ text, media: { kind: 'photo', url } }))).toMatchObject({ ok: true });
    expect(json(r.requests[0]!.body)).toMatchObject({ text, link_preview_options: { url, prefer_large_media: true, show_above_text: true } });
    expect(await ch.send(to('1'), msg({ text, media: { kind: 'photo', fileId: 'file-1' } }))).toEqual({ permanent: 'telegram caption_too_long' });
    // Telegram counts the characters after the parse, so tags and entities do not fill the caption.
    await ch.send(to('1'), msg({ html: `<b>${'&amp;'.repeat(1000)}</b>`, media: { kind: 'photo', fileId: 'file-1' } }));
    expect(r.requests.map((q) => q.url.split('/').at(-1))).toEqual(['sendMessage', 'sendPhoto']);
  });
});

describe('webpush', () => {
  it('sends an aes128gcm body with a VAPID header to the endpoint', async () => {
    const r = recorded('webpush');
    const { subscription, vapid } = pushKeys();
    const ch = new WebPushChannel({ vapid, ttlSeconds: 60, urgency: 'high' }, { fetch: r.fetch });
    expect(await ch.send(to(JSON.stringify(subscription)), msg({ title: 'Invoice' }))).toEqual({ ok: true });
    const req = r.requests[0]!;
    expect(req.url).toBe(subscription.endpoint);
    expect(req.headers['content-encoding']).toBe('aes128gcm');
    expect(req.headers.ttl).toBe('60');
    expect(req.headers.urgency).toBe('high');
    expect(req.headers.authorization).toMatch(/^vapid t=.+, k=/);
    expect(req.bytes?.length).toBeGreaterThan(0);
    expect(Buffer.from(req.bytes!).toString('utf8')).not.toContain('Invoice');
  });

  it('marks 404 and 410 as gone, and 429 as a retry with Retry-After', async () => {
    const r = recorded('webpush');
    const { subscription, vapid } = pushKeys();
    const ch = new WebPushChannel({ vapid }, { fetch: r.fetch });
    const address = JSON.stringify(subscription);
    r.next('gone');
    r.next('notFound');
    r.next('rateLimit');
    expect(await ch.send(to(address), msg())).toEqual({ permanent: 'HTTP 410 subscription gone', gone: true });
    expect(await ch.send(to(address), msg())).toEqual({ permanent: 'HTTP 404 subscription gone', gone: true });
    expect(await ch.send(to(address), msg())).toEqual({ retry: 30_000, reason: 'HTTP 429' });
  });

  it('sends providerOptions.webpush.topic as the Topic header, and no Topic without one', async () => {
    const r = recorded('webpush');
    const { subscription, vapid } = pushKeys();
    const ch = new WebPushChannel({ vapid }, { fetch: r.fetch });
    const address = JSON.stringify(subscription);
    // The topic of one mailbox account: the first 32 characters of base64url(sha256(account id)).
    const topic = createHash('sha256').update('account-1').digest('base64url').slice(0, 32);
    expect(await ch.send(to(address), msg())).toEqual({ ok: true });
    expect(await ch.send(to(address), msg({ providerOptions: { webpush: { topic } } }))).toEqual({ ok: true });
    expect(r.requests.map((q) => q.headers.topic)).toEqual([undefined, topic]);
    await expect(ch.send(to(address), msg({ providerOptions: { webpush: { topic: 'not a topic' } } }))).rejects.toMatchObject({ code: 'notify.webpush.topic' });
    expect(r.requests).toHaveLength(2);
  });

  it('fails boot config for a bad VAPID key', () => {
    expect(() => new WebPushChannel({ vapid: { subject: 'mailto:a@b.c', publicKey: 'short', privateKey: 'short' } })).toThrow();
  });
});

describe('expo', () => {
  it('maps DeviceNotRegistered to gone and MessageRateExceeded to a retry', async () => {
    const r = recorded('expo');
    const ch = new ExpoChannel({ accessToken: 'expo-access' }, { fetch: r.fetch });
    const token = 'ExponentPushToken[abc]';
    expect(await ch.send(to(token), msg({ data: { k: 1 }, action: { label: 'Open', url: 'app://i/1' } }))).toEqual({ ok: true, id: '0198a3b4-7c2e-7a51-9d0e-5f6a7b8c9d0e' });
    expect(r.requests[0]!.headers.authorization).toBe('Bearer expo-access');
    expect(json(r.requests[0]!.body)).toMatchObject({ to: token, body: 'Paid', data: { k: 1, url: 'app://i/1', type: 'billing.paid' } });
    r.next('notRegistered');
    r.next('messageRate');
    expect(await ch.send(to(token), msg())).toEqual({ permanent: 'ticket DeviceNotRegistered', gone: true });
    expect(await ch.send(to(token), msg())).toEqual({ retry: null, reason: 'ticket MessageRateExceeded' });
  });
});

describe('sms (twilio)', () => {
  it('posts a form with basic auth and maps an opted-out number to gone', async () => {
    const r = recorded('twilio');
    const sid = `AC${'1'.repeat(32)}`;
    const ch = new SmsChannel({ accountSid: sid, authToken: 'tok', messagingServiceSid: `MG${'2'.repeat(32)}` }, { fetch: r.fetch });
    expect(await ch.send(to('+15555550100'), msg({ title: 'Invoice', action: { label: 'Open', url: 'https://e.x/1' } }))).toEqual({ ok: true, id: 'SM1f0e2d3c4b5a69788796a5b4c3d2e1f0' });
    const req = r.requests[0]!;
    expect(req.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`);
    expect(req.headers.authorization).toBe(`Basic ${Buffer.from(`${sid}:tok`).toString('base64')}`);
    const form = new URLSearchParams(req.body);
    expect(form.get('To')).toBe('+15555550100');
    expect(form.get('Body')).toBe('Invoice\nPaid\nhttps://e.x/1');
    expect(form.get('MessagingServiceSid')).toBe(`MG${'2'.repeat(32)}`);
    r.next('unsubscribed');
    r.next('rateLimit');
    expect(await ch.send(to('+15555550100'), msg())).toEqual({ permanent: 'HTTP 400 21610 number unreachable', gone: true });
    expect(await ch.send(to('+15555550100'), msg())).toEqual({ retry: 2000, reason: 'HTTP 429 20429' });
  });

  it('needs from or messagingServiceSid', () => {
    expect(() => new SmsChannel({ accountSid: `AC${'1'.repeat(32)}`, authToken: 'tok' })).toThrow();
  });
});

describe('slack', () => {
  it('escapes mrkdwn and puts the action as a link', async () => {
    const r = recorded('slack');
    const ch = new SlackChannel({}, { fetch: r.fetch });
    const hook = 'https://hooks.slack.com/services/T1/B1/x';
    await ch.send(to(hook), msg({ title: '<!channel> & co', text: 'a <b>', action: { label: 'Open', url: 'https://e.x/a|b' } }));
    expect(json(r.requests[0]!.body).text).toBe('*&lt;!channel&gt; &amp; co*\na &lt;b&gt;\n<https://e.x/a%7Cb|Open>');
  });

  it('needs a webhook for address default, and maps 404 to gone and 429 to Retry-After', async () => {
    const r = recorded('slack');
    await expect(new SlackChannel({}, { fetch: r.fetch }).send(to('default'), msg())).rejects.toMatchObject({ code: 'notify.channel.address' });
    const ch = new SlackChannel({ webhookUrl: 'https://hooks.slack.com/services/T1/B1/x' }, { fetch: r.fetch });
    r.next('gone');
    r.next('rateLimit');
    expect(await ch.send(to('default'), msg())).toEqual({ permanent: 'HTTP 404 no_service', gone: true });
    expect(await ch.send(to('default'), msg())).toEqual({ retry: 30_000, reason: 'HTTP 429 rate_limited' });
  });
});

describe('discord', () => {
  it('sends an embed with no mentions, waits for the message, and maps retry_after', async () => {
    const r = recorded('discord');
    const ch = new DiscordChannel({ webhookUrl: 'https://discord.com/api/webhooks/1/t', username: 'Ops' }, { fetch: r.fetch });
    expect(await ch.send(to('default'), msg({ title: 'Deploy', action: { label: 'Open', url: 'https://e.x/d' } }))).toEqual({ ok: true, id: '1300000000000000001' });
    expect(r.requests[0]!.url).toBe('https://discord.com/api/webhooks/1/t?wait=true');
    expect(json(r.requests[0]!.body)).toEqual({
      embeds: [{ title: 'Deploy', description: 'Paid\n\nOpen', url: 'https://e.x/d' }],
      username: 'Ops',
      allowed_mentions: { parse: [] },
    });
    r.next('rateLimit');
    r.next('gone');
    expect(await ch.send(to('default'), msg())).toEqual({ retry: 512, reason: 'HTTP 429' });
    expect(await ch.send(to('default'), msg())).toEqual({ permanent: 'HTTP 404 10015 webhook gone', gone: true });
  });
});

describe('email', () => {
  const setup = (fakeCfg: Record<string, unknown> = {}) => {
    const mail = new MailManager(
      mailConfig.parse({ default: 'fake', from: 'App <noreply@example.com>', drivers: { fake: fakeCfg }, templates: { dir: `${import.meta.dirname}/../../../../../fixtures/mail` } }),
      createContainer(),
    );
    return { mail, transport: mail.driver('fake') as FakeTransport, ch: new EmailChannel({}, () => mail) };
  };

  it('sends title, text and an html link, with the delivery id as idempotency key', async () => {
    const { ch, transport } = setup();
    await ch.send(to('ada@example.com'), msg({ title: 'Invoice paid', text: 'Thanks\nBye', action: { label: 'Open', url: 'https://e.x/"x' } }));
    const m = transport.last().message;
    expect(m.subject).toBe('Invoice paid');
    expect(m.text).toBe('Thanks\nBye\n\nOpen: https://e.x/"x');
    expect(m.html).toBe('<p>Thanks<br>Bye</p><p><a href="https://e.x/&quot;x">Open</a></p>');
    expect(m.idempotencyKey).toBe('notify-00000000-0000-7000-8000-000000000001');
  });

  it('leaves out the idempotency key for a transport without it, and takes the first line as subject', async () => {
    const { ch, transport } = setup({ capabilities: [] });
    await ch.send(to('ada@example.com'), msg({ text: 'First line\nsecond' }));
    expect(transport.last().message.subject).toBe('First line');
    expect(transport.last().message.idempotencyKey).toBeUndefined();
  });

  it('sends the unsubscribe link of the message as List-Unsubscribe with one click', async () => {
    const { ch, transport } = setup();
    const url = 'https://app.example.com/v1/unsubscribe/abc.def';
    await ch.send(to('ada@example.com'), { ...msg({ text: 'News' }), unsubscribeUrl: url });
    expect(transport.last().message.headers).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });

  it('renders a mail template in the recipient locale', async () => {
    const { ch, transport } = setup();
    const r = await ch.send({ ...to('ada@example.com'), locale: 'de' }, msg({ template: { id: 'paid', vars: { name: 'Ada' } } }));
    expect(r).toMatchObject({ ok: true });
    expect(transport.last().message.subject).toBe('Bezahlt, Ada');
  });
});

describe('retryAfterMs', () => {
  it('reads seconds and an HTTP date', () => {
    expect(retryAfterMs(new Headers({ 'retry-after': '3' }))).toBe(3000);
    expect(retryAfterMs(new Headers({ 'retry-after': new Date(10_000).toUTCString() }), 4000)).toBe(6000);
    expect(retryAfterMs(new Headers({ 'retry-after': 'soon' }))).toBeNull();
    expect(retryAfterMs(new Headers())).toBeNull();
  });
});

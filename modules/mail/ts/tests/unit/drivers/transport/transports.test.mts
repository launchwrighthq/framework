import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { MailgunTransport, parseAddress, RapidmailTransport, ResendTransport, SmtpTransport } from '../../../../src/index.mts';
import { FakeTransport } from '../../../../src/testing/index.mts';
import { emulateMailgun, emulateRapidmail, emulateResend, MAILGUN, RAPIDMAIL, rapidmailStatus, RESEND } from '../../../support/emulators.mts';
import { closedPort } from '../../../support/closed-port.mts';
import { startSmtp } from '../../../support/smtp-server.mts';

const FROM = 'Launchwright <noreply@example.com>';

async function failure(promise: Promise<unknown>): Promise<any> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

const FULL = {
  to: [{ email: 'ada@example.com', name: 'Ada, Countess' }, 'grace@example.com'],
  cc: 'cc@example.com',
  bcc: 'hidden@example.com',
  replyTo: 'help@example.com',
  subject: 'Your order',
  html: '<p>Shipped</p>',
  text: 'Shipped',
  headers: { 'X-Entity-Ref-ID': 'order-42' },
  tags: { kind: 'shipping' },
  attachments: [{ filename: 'note.txt', content: 'hello file', contentType: 'text/plain' }],
};

describe('addresses', () => {
  it('parses the forms that a message takes', () => {
    expect(parseAddress('ada@example.com')).toEqual({ email: 'ada@example.com' });
    expect(parseAddress('Ada <ada@example.com>')).toEqual({ email: 'ada@example.com', name: 'Ada' });
    expect(parseAddress('"Ada, Countess" <ada@example.com>')).toEqual({ email: 'ada@example.com', name: 'Ada, Countess' });
    expect(parseAddress({ email: 'ada@example.com', name: ' ' })).toEqual({ email: 'ada@example.com' });
    expect(parseAddress('ada@localhost')).toBeNull();
    expect(parseAddress('a@b.example\nBcc: x@y.example')).toBeNull();
  });
});

describe('mailgun transport', () => {
  it('posts a multipart form with basic auth and gives the id without angle brackets', async () => {
    const mg = emulateMailgun({ apiKey: 'key-test', domain: 'mg.example.com', host: 'https://api.eu.mailgun.net' });
    const d = new MailgunTransport({ apiKey: 'key-test', domain: 'mg.example.com', region: 'eu', from: FROM }, { fetch: mg.fetch });
    const r = await d.send({ ...FULL, idempotencyKey: undefined, providerOptions: { mailgun: { 'o:tracking': 'no' }, resend: { x: 1 } } } as never);
    expect(r).toEqual({ messageId: '20261111090000.1.4F2A9C3E5B7D1E0F@mg.example.com', driver: 'mailgun', providerMetadata: { id: MAILGUN.send.body.id } });
    const call = mg.calls[0]!;
    expect(call.url).toBe('https://api.eu.mailgun.net/v3/mg.example.com/messages');
    expect(call.headers.authorization).toBe(`Basic ${Buffer.from('api:key-test').toString('base64')}`);
    expect(call.form).toEqual([
      ['from', FROM],
      ['to', '"Ada, Countess" <ada@example.com>'],
      ['to', 'grace@example.com'],
      ['cc', 'cc@example.com'],
      ['bcc', 'hidden@example.com'],
      ['subject', 'Your order'],
      ['text', 'Shipped'],
      ['html', '<p>Shipped</p>'],
      ['h:Reply-To', 'help@example.com'],
      ['h:X-Entity-Ref-ID', 'order-42'],
      ['v:kind', 'shipping'],
      ['attachment', { filename: 'note.txt', type: 'text/plain', text: 'hello file' }],
      ['o:tracking', 'no'],
    ]);
  });

  it('turns the recorded errors into rejected or unreachable, without body text', async () => {
    const bad = emulateMailgun({ apiKey: 'key-test', domain: 'mg.example.com' });
    const wrongKey = new MailgunTransport({ apiKey: 'key-wrong', domain: 'mg.example.com', from: FROM }, { fetch: bad.fetch });
    expect(await failure(wrongKey.send({ to: 'a@example.com', subject: 's', text: 't' }))).toMatchObject({
      code: 'mail.transport.rejected',
      context: { status: 401, code: 'unknown', retryable: false },
    });
    const busy = emulateMailgun({ apiKey: 'k', domain: 'mg.example.com', answer: MAILGUN.busy });
    const err = await failure(new MailgunTransport({ apiKey: 'k', domain: 'mg.example.com', from: FROM }, { fetch: busy.fetch }).send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { status: 503, retryable: true } });
    const badFrom = emulateMailgun({ apiKey: 'k', domain: 'mg.example.com', answer: MAILGUN.badFrom });
    const e400 = await failure(new MailgunTransport({ apiKey: 'k', domain: 'mg.example.com', from: FROM }, { fetch: badFrom.fetch }).send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(e400.message).not.toContain('parameter');
    expect(e400.context).not.toHaveProperty('reason');
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await failure(new MailgunTransport({ apiKey: 'k', domain: 'd.example', from: FROM }, { fetch: down }).send({ to: 'a@example.com', subject: 's', text: 't' }))).toMatchObject({
      code: 'mail.transport.unreachable',
      context: { retryable: true },
    });
  });
});

describe('a refused recipient', () => {
  const msg = { to: 'a@example.com', subject: 's', text: 't' };

  it('gives reason recipient for the mailgun answer that names the to parameter, without its text', async () => {
    const mg = emulateMailgun({ apiKey: 'k', domain: 'mg.example.com', answer: MAILGUN.badTo });
    const err = await failure(new MailgunTransport({ apiKey: 'k', domain: 'mg.example.com', from: FROM }, { fetch: mg.fetch }).send(msg));
    expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { status: 400, reason: 'recipient', retryable: false } });
    expect(`${err.message} ${JSON.stringify(err.context)}`).not.toContain('parameter');
  });

  it('gives reason recipient for the resend answer that names the to field only', async () => {
    const send = async (answer: typeof RESEND.validation) => failure(new ResendTransport({ apiKey: 'k', from: FROM }, { fetch: emulateResend({ apiKey: 'k', answer }).fetch }).send(msg));
    const err = await send(RESEND.validation);
    expect(err).toMatchObject({ context: { status: 422, code: 'validation_error', reason: 'recipient', retryable: false } });
    expect(`${err.message} ${JSON.stringify(err.context)}`).not.toContain('field');
    expect((await send(RESEND.badFrom)).context).not.toHaveProperty('reason');
    expect((await send(RESEND.rateLimit)).context).not.toHaveProperty('reason');
  });

  it('reads the recipient refusals of smtp from the RCPT answer', async () => {
    const smtp = await startSmtp({
      rcpt: {
        'plain@example.com': '550 Mailbox unavailable',
        'unknown@example.com': '550 5.1.1 No such user',
        'full@example.com': '552 5.2.2 Mailbox full',
        'relay@example.com': '554 5.7.1 Relay access denied',
        'norelay@example.com': '550 relay not permitted',
        'long@example.com': '552 5.2.3 Message length exceeds the limit',
        'sender@example.com': '550 5.1.8 Sender address rejected',
        'later@example.com': '450 4.2.0 Greylisted',
      },
    });
    const data = await startSmtp({ reject: 550 });
    try {
      const d = new SmtpTransport({ host: '127.0.0.1', port: smtp.port, security: 'none', from: FROM });
      const contextOf = async (...to: string[]) => (await failure(d.send({ ...msg, to }))).context;
      for (const to of ['unknown@example.com', 'full@example.com']) expect(await contextOf(to)).toMatchObject({ reason: 'recipient', retryable: false });
      for (const to of ['plain@example.com', 'norelay@example.com', 'long@example.com', 'relay@example.com', 'sender@example.com', 'later@example.com']) expect(await contextOf(to)).not.toHaveProperty('reason');
      expect(await contextOf('relay@example.com', 'unknown@example.com')).not.toHaveProperty('reason');
      expect((await failure(new SmtpTransport({ host: '127.0.0.1', port: data.port, security: 'none', from: FROM }).send(msg))).context).not.toHaveProperty('reason');
    } finally {
      await smtp.close();
      await data.close();
    }
  });

  it('lets the fake transport refuse the addresses of its config', async () => {
    const fake = new FakeTransport({ from: FROM, refuse: ['A@example.com'] });
    expect(await failure(fake.send(msg))).toMatchObject({ code: 'mail.transport.rejected', context: { driver: 'fake', reason: 'recipient', retryable: false } });
    expect(fake.sent).toEqual([]);
    await fake.send({ ...msg, to: 'b@example.com' });
    expect(fake.sent).toHaveLength(1);
  });
});

describe('resend transport', () => {
  it('posts JSON with the bearer key and the Idempotency-Key header', async () => {
    const re = emulateResend({ apiKey: 're_test' });
    const d = new ResendTransport({ apiKey: 're_test', from: FROM }, { fetch: re.fetch });
    await d.send({ ...FULL, idempotencyKey: 'order-42', providerOptions: { resend: { scheduled_at: 'in 1 min' } } });
    const call = re.calls[0]!;
    expect(call.headers['idempotency-key']).toBe('order-42');
    expect(call.json).toEqual({
      from: FROM,
      to: ['"Ada, Countess" <ada@example.com>', 'grace@example.com'],
      subject: 'Your order',
      cc: ['cc@example.com'],
      bcc: ['hidden@example.com'],
      reply_to: ['help@example.com'],
      html: '<p>Shipped</p>',
      text: 'Shipped',
      headers: { 'X-Entity-Ref-ID': 'order-42' },
      attachments: [{ filename: 'note.txt', content: Buffer.from('hello file').toString('base64'), content_type: 'text/plain' }],
      tags: [{ name: 'kind', value: 'shipping' }],
      scheduled_at: 'in 1 min',
    });
  });

  it('names the error code of the recorded 422 and 429 answers', async () => {
    const v = emulateResend({ apiKey: 'k', answer: RESEND.validation });
    const err = await failure(new ResendTransport({ apiKey: 'k', from: FROM }, { fetch: v.fetch }).send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { status: 422, code: 'validation_error', retryable: false } });
    expect(err.message).toBe('resend POST /emails: HTTP 422 validation_error');
    const rl = emulateResend({ apiKey: 'k', answer: RESEND.rateLimit });
    expect(await failure(new ResendTransport({ apiKey: 'k', from: FROM }, { fetch: rl.fetch }).send({ to: 'a@example.com', subject: 's', text: 't' }))).toMatchObject({
      context: { status: 429, code: 'rate_limit_exceeded', retryable: true },
    });
  });

  it('refuses a redirect and sends the bearer key to no other host', async () => {
    const trap = await redirectTrap();
    const err = await failure(new ResendTransport({ apiKey: 're_test', from: FROM, endpoint: trap.origin }).send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { status: 302, code: 'redirect', retryable: false } });
    expect(trap.reached).toEqual([]);
  });
});

describe('rapidmail transport', () => {
  it('posts the body of POST /v1/emails', async () => {
    const rm = emulateRapidmail({ apiKey: 'rm_live_test' });
    const d = new RapidmailTransport({ apiKey: 'rm_live_test', from: FROM }, { fetch: rm.fetch });
    const r = await d.send({ ...FULL, idempotencyKey: 'order-42' });
    expect(r).toEqual({ messageId: 'em_7Hq2XkP9mR4sT1vW3y01', driver: 'rapidmail', providerMetadata: { confirmed: 'left' } });
    const call = rm.calls[0]!;
    expect(call.url).toBe('https://api.rapidmail.work/v1/emails');
    expect(call.headers).toMatchObject({ authorization: 'Bearer rm_live_test', 'idempotency-key': 'order-42' });
    expect(call.json).toEqual({
      from: FROM,
      to: ['ada@example.com', 'grace@example.com'],
      subject: 'Your order',
      cc: ['cc@example.com'],
      bcc: ['hidden@example.com'],
      replyTo: 'help@example.com',
      html: '<p>Shipped</p>',
      text: 'Shipped',
      headers: { 'X-Entity-Ref-ID': 'order-42' },
      attachments: [{ filename: 'note.txt', content: Buffer.from('hello file').toString('base64'), contentType: 'text/plain' }],
      tags: [{ name: 'kind', value: 'shipping' }],
    });
  });

  it('reads the email until an event shows that it left', async () => {
    const rm = emulateRapidmail({ apiKey: 'k', statuses: [rapidmailStatus('emailAccepted'), rapidmailStatus('emailQueued')] });
    const waits: number[] = [];
    const d = new RapidmailTransport({ apiKey: 'k', from: FROM }, { fetch: rm.fetch, sleep: async (ms) => void waits.push(ms) });
    const r = await d.send({ to: 'a@example.com', subject: 's', text: 't' });
    expect(r).toMatchObject({ driver: 'rapidmail', providerMetadata: { confirmed: 'left' } });
    expect(rm.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(['POST /v1/emails', `GET /v1/emails/${r.messageId}`, `GET /v1/emails/${r.messageId}`]);
    expect(waits).toEqual([2_500]);
  });

  it('throws submission_failed for an email that stays failed through the window', async () => {
    const rm = emulateRapidmail({ apiKey: 'k', statuses: [rapidmailStatus('emailFailed')] });
    const d = new RapidmailTransport({ apiKey: 'k', from: FROM, confirmMs: 10_000, confirmPollMs: 2_500 }, { fetch: rm.fetch, sleep: async () => undefined });
    const err = await failure(d.send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { code: 'submission_failed', retryable: true } });
    expect(rm.calls.filter((c) => c.method === 'GET')).toHaveLength(5);
  });

  it('throws unconfirmed with the message id for an email that stays pending through the window', async () => {
    const rm = emulateRapidmail({ apiKey: 'k', statuses: [rapidmailStatus('emailAccepted')] });
    const d = new RapidmailTransport({ apiKey: 'k', from: FROM, confirmMs: 10_000, confirmPollMs: 2_500 }, { fetch: rm.fetch, sleep: async () => undefined });
    const err = await failure(d.send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { code: 'unconfirmed', retryable: true, messageId: 'em_7Hq2XkP9mR4sT1vW3y01' } });
    expect(rm.calls.filter((c) => c.method === 'GET')).toHaveLength(5);
  });

  it('polls every 2500 ms for 25000 ms by default before it gives up on a pending email', async () => {
    const rm = emulateRapidmail({ apiKey: 'k', statuses: [rapidmailStatus('emailAccepted')] });
    const waits: number[] = [];
    const d = new RapidmailTransport({ apiKey: 'k', from: FROM }, { fetch: rm.fetch, sleep: async (ms) => void waits.push(ms) });
    expect(d.config).toMatchObject({ confirmMs: 25_000, confirmPollMs: 2_500 });
    const err = await failure(d.send({ to: 'a@example.com', subject: 's', text: 't' }));
    expect(err).toMatchObject({ context: { code: 'unconfirmed' } });
    expect(waits).toEqual(Array.from({ length: 10 }, () => 2_500));
  });

  it('trusts the 200 when the email cannot be read', async () => {
    const rm = emulateRapidmail({ apiKey: 'k', statuses: [RAPIDMAIL.emailForbidden] });
    const d = new RapidmailTransport({ apiKey: 'k', from: FROM }, { fetch: rm.fetch, sleep: async () => undefined });
    const r = await d.send({ to: 'a@example.com', subject: 's', text: 't' });
    expect(r.providerMetadata).toEqual({ confirmed: 'unread' });
  });

  it('skips the status read when confirmMs is 0', async () => {
    const rm = emulateRapidmail({ apiKey: 'k' });
    const r = await new RapidmailTransport({ apiKey: 'k', from: FROM, confirmMs: 0 }, { fetch: rm.fetch }).send({ to: 'a@example.com', subject: 's', text: 't' });
    expect(r).toEqual({ messageId: 'em_7Hq2XkP9mR4sT1vW3y01', driver: 'rapidmail' });
    expect(rm.calls).toHaveLength(1);
  });

  it('names domain_not_ready and sending_limit', async () => {
    for (const [answer, code, retryable] of [
      [RAPIDMAIL.domainNotReady, 'domain_not_ready', false],
      [RAPIDMAIL.sendingLimit, 'sending_limit', true],
    ] as const) {
      const rm = emulateRapidmail({ apiKey: 'k', answer });
      const err = await failure(new RapidmailTransport({ apiKey: 'k', from: FROM }, { fetch: rm.fetch }).send({ to: 'a@example.com', subject: 's', text: 't' }));
      expect(err).toMatchObject({ code: 'mail.transport.rejected', context: { code, retryable } });
    }
  });
});

describe('smtp transport', () => {
  const servers: Array<{ close: () => Promise<void> }> = [];
  afterAll(async () => {
    for (const s of servers) await s.close();
  });

  it('sends one message: bcc in the envelope only, headers and attachments in the data', async () => {
    const smtp = await startSmtp();
    servers.push(smtp);
    const d = new SmtpTransport({ host: '127.0.0.1', port: smtp.port, security: 'none', from: FROM });
    const r = await d.send({ ...FULL, tags: undefined, providerOptions: { smtp: { priority: 'high' } } });
    const got = smtp.received[0]!;
    expect(got.from).toBe('noreply@example.com');
    expect(got.to.sort()).toEqual(['ada@example.com', 'cc@example.com', 'grace@example.com', 'hidden@example.com']);
    expect(got.data).not.toMatch(/^Bcc:/im);
    expect(got.data).toMatch(/^X-Entity-Ref-ID: order-42/m);
    expect(got.data).toMatch(/^X-Priority: 1/m);
    expect(got.data).toContain('filename=note.txt');
    expect(got.data).toContain(`Message-ID: <${r.messageId}>`);
  });

  it('gives rejected for 5xx, retryable for 4xx, and unreachable without a server', async () => {
    const hard = await startSmtp({ reject: 550 });
    const soft = await startSmtp({ reject: 451 });
    servers.push(hard, soft);
    const msg = { to: 'a@example.com', subject: 's', text: 't' };
    expect(await failure(new SmtpTransport({ host: '127.0.0.1', port: hard.port, security: 'none', from: FROM }).send(msg))).toMatchObject({
      code: 'mail.transport.rejected',
      context: { status: 550, retryable: false },
    });
    expect(await failure(new SmtpTransport({ host: '127.0.0.1', port: soft.port, security: 'none', from: FROM }).send(msg))).toMatchObject({
      context: { status: 451, retryable: true },
    });
    const closed = await closedPort();
    expect(await failure(new SmtpTransport({ host: '127.0.0.1', port: closed, security: 'none', from: FROM, timeoutMs: 2000 }).send(msg))).toMatchObject({
      code: 'mail.transport.unreachable',
    });
  });

  it('needs user and pass together', () => {
    expect(() => new SmtpTransport({ host: 'smtp.example.com', user: 'u' })).toThrow();
  });
});

import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import { dbProvider, DB, USER_DATA, UserDataHookRegistry } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { BootError, createApp, jsonLogger, LaunchwrightError, provider } from '@launchwrighthq/kernel';
import { registeredSchedules } from '@launchwrighthq/queue';
import { describe, expect, it } from 'vitest';
import { FakeTransport, LogTransport, MAIL, mailProvider, mailTemplates } from '../../src/index.mts';

/** A config value: the boot fails before anything connects. */
const SMTP_PORT = 25;
const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');
const lines: string[] = [];
const logger = jsonLogger({ write: (l: string) => lines.push(l) });

async function boot(mail: Record<string, unknown>, opts: { db?: boolean; env?: string } = {}) {
  const app = createApp({
    providers: opts.db ? [mailProvider, dbProvider] : [mailProvider],
    config: { mail, ...(opts.db ? { db: { driver: 'pglite' } } : {}) },
    env: opts.env ?? 'local',
    logger,
  });
  await app.boot();
  return app;
}

async function bootError(mail: Record<string, unknown>): Promise<BootError> {
  const err = await boot(mail).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('mailProvider', () => {
  it('binds MAIL with the log transport by default and fills from from config mail.from', async () => {
    const app = await boot({ from: 'App <noreply@example.com>' });
    const mail = app.get(MAIL);
    expect(mail.driver()).toBeInstanceOf(LogTransport);
    lines.length = 0;
    const r = await mail.send({ to: 'ada@example.com', subject: 'Hi', text: 'Hello' });
    expect(r.driver).toBe('log');
    const line = JSON.parse(lines.find((l) => l.includes('mail.sent'))!);
    expect(line).toMatchObject({ msg: 'mail.sent', from: 'App <noreply@example.com>', to: ['ada@example.com'], subject: 'Hi' });
    expect(line.text).toBeUndefined();
  });

  it.each(['local', 'test'])('keeps the sign-in code of the subject in the log of %s, with no warning', async (env) => {
    const app = await boot({ from: 'noreply@example.com' }, { env });
    lines.length = 0;
    await app.get(MAIL).send({ to: 'ada@example.com', subject: 'Your code is 493817', text: 'Your code is 493817' });
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toEqual([expect.objectContaining({ msg: 'mail.sent', subject: 'Your code is 493817' })]);
  });

  it.each(['production', 'staging'])('writes the subject length in %s, and warns once that no mail is sent', async (env) => {
    const app = await boot({ from: 'noreply@example.com' }, { env });
    lines.length = 0;
    const message = { to: 'ada@example.com', subject: 'Your code is 493817', text: 'Your code is 493817' };
    await app.get(MAIL).send(message);
    await app.get(MAIL).send(message);
    expect(lines.join('\n')).not.toContain('493817');
    const written = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(written.map((l) => l.msg)).toEqual(['mail.not_sent', 'mail.sent', 'mail.sent']);
    expect(written[0]).toMatchObject({ level: 'warn', driver: 'log', env });
    expect(written[1]).toMatchObject({ subjectLength: message.subject.length });
    expect(written[1]).not.toHaveProperty('subject');
  });

  it('fails boot with BootError that names a missing transport key', async () => {
    const err = await bootError({ default: 'mailgun', drivers: { mailgun: { domain: 'mg.example.com' } } });
    expect(err.context).toMatchObject({ module: 'mail', key: 'mail.drivers.mailgun.apiKey', envFile: '.env.local' });
    expect(err.message).toContain('mail.drivers.mailgun.apiKey');
    expect((await bootError({ default: 'rapidmail' })).context.key).toBe('mail.drivers.rapidmail.apiKey');
    expect((await bootError({ default: 'smtp', drivers: { smtp: { port: SMTP_PORT } } })).context.key).toBe('mail.drivers.smtp.host');
  });

  it('fails boot for an unknown transport and a bad webhook secret', async () => {
    expect((await bootError({ default: 'postmark' })).context.key).toBe('mail.default');
    expect((await bootError({ inbound: { resend: { secret: 'plain' } } })).context.key).toBe('mail.inbound.resend.secret');
  });

  it('sends a template message through a named transport', async () => {
    const app = await boot({
      default: 'log',
      from: 'App <noreply@example.com>',
      drivers: { fake: {} },
      templates: { dir: join(FIXTURES, 'templates') },
    });
    const mail = app.get(MAIL);
    const r = await mail.send({ template: 'welcome', locale: 'de', vars: { name: 'Ada', count: 2, url: 'https://x.example' }, to: 'ada@example.com', tags: { kind: 'welcome' } }, 'fake');
    const fake = mail.driver('fake') as FakeTransport;
    expect(r).toEqual({ messageId: 'fake-1', driver: 'fake' });
    expect(fake.last().message).toMatchObject({ subject: 'Willkommen, Ada', tags: { kind: 'welcome' }, from: { email: 'noreply@example.com', name: 'App' } });
    expect(fake.last().message.html).toContain('Sie haben 2 neue Nachrichten.');
  });

  it('fails boot with config.key.unknown for the removed key mail.mailbox', async () => {
    const err = await boot({ mailbox: { default: 'fake', drivers: { fake: {} } } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'config.key.unknown', context: { key: 'mail.mailbox' } });
    expect((err as Error).message).toContain('reads no inbox');
  });

  it('throws mail.template.store without a DB binding', async () => {
    const bare = await boot({});
    expect(() => bare.get(MAIL).templates).toThrow(expect.objectContaining({ code: 'mail.template.store' }));
  });

  it('verifies a webhook through mail.inbound', async () => {
    const secret = 'whsec_providerTestSecret';
    const app = await boot({ inbound: { rapidmail: { secret, toleranceSeconds: 0 } } });
    const body = JSON.stringify({ event: 'email.opened', delivery: 'wd_1', at: '2026-11-11T09:00:00.000Z', email: { id: 'em_1', recipient: 'a@example.com' } });
    const v1 = createHmac('sha256', secret).update(`1794387600.${body}`).digest('hex');
    const events = await app.get(MAIL).inbound.verify('rapidmail', body, { 'rapidmail-signature': `t=1794387600,v1=${v1}` });
    expect(events).toEqual([expect.objectContaining({ type: 'opened', messageId: 'em_1', recipient: 'a@example.com' })]);
  });

  it('schedules job mail.outbox only with config mail.outbox.enabled', async () => {
    const named = () => registeredSchedules().filter((s) => s.name === 'mail.outbox');
    const off = await boot({});
    expect(named()).toEqual([]);
    await off.shutdown();
    const on = await boot({ outbox: { enabled: true, cron: '*/2 * * * *' } });
    expect(named().map((s) => [s.cron, s.def.kind])).toEqual([['*/2 * * * *', 'mail.outbox']]);
    await on.shutdown();
    expect(named()).toEqual([]);
  });

  it('schedules the daily job mail.outbox.purge with config mail.outbox.enabled', async () => {
    const named = () => registeredSchedules().filter((s) => s.name === 'mail.outbox.purge');
    const off = await boot({});
    expect(named()).toEqual([]);
    await off.shutdown();
    const on = await boot({ outbox: { enabled: true } });
    expect(named().map((s) => [s.cron, s.def.kind])).toEqual([['53 3 * * *', 'mail.outbox.purge']]);
    await on.shutdown();
    expect(named()).toEqual([]);
  });

  it('registers the mail user data hook when the app binds USER_DATA', async () => {
    const hooks = new UserDataHookRegistry();
    const app = createApp({ providers: [provider({ name: 'accounts', register: (a) => a.instance(USER_DATA, hooks) }), mailProvider], config: { mail: {} } });
    await app.boot();
    expect(hooks.list().map((h) => [h.module, h.order])).toEqual([['mail', 70]]);
    await app.shutdown();
  });

  it('keeps the mail.outbox schedule of one app when another app in the process shuts down', async () => {
    const named = () => registeredSchedules().filter((s) => s.name === 'mail.outbox');
    const first = await boot({ outbox: { enabled: true } });
    const second = await boot({ outbox: { enabled: true } });
    await first.shutdown();
    expect(named()).toHaveLength(1);
    await second.shutdown();
    expect(named()).toEqual([]);
  });

  it('uses mail_templates through DB when the db module is installed', async () => {
    const app = await boot({ drivers: { fake: {} }, default: 'fake', from: 'a@example.com', templates: { dir: join(FIXTURES, 'templates') } }, { db: true });
    await createTables(app.get(DB), [mailTemplates]);
    const mail = app.get(MAIL);
    await mail.templates.publish('welcome', { messages: { en: { subject: 'From the table, {name}' } } });
    expect((await mail.render('welcome', 'en', { name: 'Ada', count: 1, url: 'u' })).subject).toBe('From the table, Ada');
    await app.shutdown();
  });
});

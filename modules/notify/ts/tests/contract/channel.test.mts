import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { type FakeTransport, MailManager, mailConfig } from '@launchwrighthq/mail';
import { afterAll } from 'vitest';
import {
  type Channel,
  DiscordChannel,
  EmailChannel,
  ExpoChannel,
  InAppChannel,
  LogChannel,
  SlackChannel,
  SmsChannel,
  TelegramChannel,
  WebPushChannel,
} from '../../src/index.mts';
import { type ContractAnswer, type ContractChannel, type ContractHooks, channelContract, createNotifyTables, FakeChannel } from '../../src/testing/index.mts';
import { pushKeys, recorded } from '../support/recorded.mts';

const as = (channel: Channel, contract: ContractHooks): ContractChannel => Object.assign(channel, { contract });

runContract(channelContract, () => {
  const fake = new FakeChannel();
  const answers: Record<ContractAnswer, Parameters<FakeChannel['respond']>[0]> = {
    ok: { ok: true },
    rateLimit: { retry: 1000, reason: 'HTTP 429' },
    serverError: { retry: null, reason: 'HTTP 503' },
    refused: { permanent: 'HTTP 400' },
    unreachable: { retry: null, reason: 'no answer' },
  };
  return as(fake, { address: 'anyone', badAddress: 'invalid-address', next: (a) => (fake.respond(answers[a]), true) });
});

runContract(channelContract, () => as(new LogChannel({}, { info: () => undefined }), { address: 'anyone', next: (a) => a === 'ok' }));

const db = await createTestDb();
await createNotifyTables(db);
afterAll(() => db.close());
runContract(channelContract, () => as(new InAppChannel({}, () => db), { address: 'u-1', userId: 'u-1', badAddress: 'u-2', next: (a) => a === 'ok' }));

runContract(channelContract, () => {
  const r = recorded('telegram');
  return as(new TelegramChannel({ botToken: '123456:ABC-test_token' }, { fetch: r.fetch }), r.hooks('123456789', { badAddress: 'not a chat' }));
});

runContract(channelContract, () => {
  const r = recorded('webpush');
  const { subscription, vapid } = pushKeys();
  return as(new WebPushChannel({ vapid }, { fetch: r.fetch }), r.hooks(JSON.stringify(subscription), { badAddress: '{"endpoint":"http://insecure.example.com"}' }));
});

runContract(channelContract, () => {
  const r = recorded('expo');
  return as(new ExpoChannel({}, { fetch: r.fetch }), r.hooks('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]', { badAddress: 'not-a-token' }));
});

runContract(channelContract, () => {
  const r = recorded('twilio');
  return as(
    new SmsChannel({ accountSid: `AC${'0'.repeat(32)}`, authToken: 'twilio-auth-token', from: '+15005550001' }, { fetch: r.fetch }),
    r.hooks('+15005550006', { badAddress: '0049 123' }),
  );
});

runContract(channelContract, () => {
  const r = recorded('slack');
  return as(new SlackChannel({ webhookUrl: 'https://hooks.slack.com/services/T000/B000/XXXX' }, { fetch: r.fetch }), r.hooks('default', { badAddress: 'http://hooks.example.com/x' }));
});

runContract(channelContract, () => {
  const r = recorded('discord');
  return as(new DiscordChannel({}, { fetch: r.fetch }), r.hooks('https://discord.com/api/webhooks/1100000000000000001/token-abc', { badAddress: 'ftp://discord.com/x' }));
});

runContract(channelContract, () => {
  const mail = new MailManager(mailConfig.parse({ default: 'fake', from: 'App <noreply@example.com>', drivers: { fake: {} } }), createContainer());
  const transport = mail.driver('fake') as FakeTransport;
  const failures: Record<Exclude<ContractAnswer, 'ok'>, LaunchwrightError> = {
    rateLimit: new LaunchwrightError('mail.transport.rejected', 'fake HTTP 429', { context: { status: 429, retryable: true } }),
    serverError: new LaunchwrightError('mail.transport.rejected', 'fake HTTP 503', { context: { status: 503, retryable: true } }),
    refused: new LaunchwrightError('mail.transport.rejected', 'fake HTTP 422', { context: { status: 422, retryable: false } }),
    unreachable: new LaunchwrightError('mail.transport.unreachable', 'fake no answer', { context: { status: 0, retryable: true } }),
  };
  return as(new EmailChannel({}, () => mail), {
    address: 'ada@example.com',
    badAddress: 'not an address',
    next: (a) => {
      if (a !== 'ok') transport.failNext(failures[a]);
      return true;
    },
    requests: () => transport.sent.map((s) => s.message.subject),
  });
});

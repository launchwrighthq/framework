import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll } from 'vitest';
import { LogTransport, MailgunTransport, RapidmailTransport, ResendTransport, SmtpTransport } from '../../src/index.mts';
import { CONTRACT_FROM, FakeTransport, transportContract } from '../../src/testing/index.mts';
import { emulateMailgun, emulateRapidmail, emulateResend } from '../support/emulators.mts';
import { startSmtp } from '../support/smtp-server.mts';

const silent = { info: () => undefined, warn: () => undefined };

runContract(transportContract, () => new FakeTransport({ from: CONTRACT_FROM }));
runContract(transportContract, () => new FakeTransport({ from: CONTRACT_FROM, capabilities: [] }));
runContract(transportContract, () => new LogTransport({ from: CONTRACT_FROM }, silent, 'local'));
runContract(transportContract, () => new LogTransport({ from: CONTRACT_FROM }, silent, 'production'));

runContract(transportContract, () => {
  const mg = emulateMailgun({ apiKey: 'key-test', domain: 'mg.example.com' });
  return new MailgunTransport({ apiKey: 'key-test', domain: 'mg.example.com', from: CONTRACT_FROM }, { fetch: mg.fetch });
});

runContract(transportContract, () => {
  const re = emulateResend({ apiKey: 're_test' });
  return new ResendTransport({ apiKey: 're_test', from: CONTRACT_FROM }, { fetch: re.fetch });
});

runContract(transportContract, () => {
  const rm = emulateRapidmail({ apiKey: 'rm_live_test' });
  return new RapidmailTransport({ apiKey: 'rm_live_test', from: CONTRACT_FROM }, { fetch: rm.fetch });
});

const smtp = await startSmtp({ user: 'lw', pass: 'smtp-pass' });
afterAll(() => smtp.close());

runContract(
  transportContract,
  () => new SmtpTransport({ host: '127.0.0.1', port: smtp.port, security: 'none', user: 'lw', pass: 'smtp-pass', from: CONTRACT_FROM }),
);

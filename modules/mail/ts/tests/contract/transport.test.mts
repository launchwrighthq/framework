import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll } from 'vitest';
import { LogTransport, MailgunTransport, RapidmailTransport, ResendTransport, SmtpTransport } from '../../src/index.mts';
import { CONTRACT_FROM, CONTRACT_REFUSED, FakeTransport, transportContract } from '../../src/testing/index.mts';
import { emulateMailgun, emulateRapidmail, emulateResend } from '../support/emulators.mts';
import { startSmtp } from '../support/smtp-server.mts';

const silent = { info: () => undefined, warn: () => undefined };

runContract(transportContract, () => new FakeTransport({ from: CONTRACT_FROM, refuse: [CONTRACT_REFUSED] }));
runContract(transportContract, () => new FakeTransport({ from: CONTRACT_FROM, capabilities: [] }));
runContract(transportContract, () => new LogTransport({ from: CONTRACT_FROM }, silent, 'local'));
runContract(transportContract, () => new LogTransport({ from: CONTRACT_FROM }, silent, 'production'));

runContract(transportContract, () => {
  const mg = emulateMailgun({ apiKey: 'key-test', domain: 'mg.example.com', refuse: CONTRACT_REFUSED });
  return new MailgunTransport({ apiKey: 'key-test', domain: 'mg.example.com', from: CONTRACT_FROM }, { fetch: mg.fetch });
});

runContract(transportContract, () => {
  const re = emulateResend({ apiKey: 're_test', refuse: CONTRACT_REFUSED });
  return new ResendTransport({ apiKey: 're_test', from: CONTRACT_FROM }, { fetch: re.fetch });
});

runContract(transportContract, () => {
  const rm = emulateRapidmail({ apiKey: 'rm_live_test' });
  return new RapidmailTransport({ apiKey: 'rm_live_test', from: CONTRACT_FROM }, { fetch: rm.fetch });
});

const smtp = await startSmtp({ user: 'lw', pass: 'smtp-pass', rcpt: { [CONTRACT_REFUSED]: '550 5.1.1 No such user' } });
afterAll(() => smtp.close());

runContract(
  transportContract,
  () => new SmtpTransport({ host: '127.0.0.1', port: smtp.port, security: 'none', user: 'lw', pass: 'smtp-pass', from: CONTRACT_FROM }),
);

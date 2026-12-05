// The AuthMethod contract suite on every built-in method. OIDC methods run against an emulator
// over recorded answer shapes; no test calls a live service.
import { runContract } from '@launchwrighthq/kernel/testing';
import {
  EmailOtpMethod,
  GoogleMethod,
  hashPassword,
  MagicLinkMethod,
  PasswordMethod,
  TelegramInitDataMethod,
  TelegramOidcMethod,
} from '../../src/index.mts';
import { FakeMethod, methodContract, methodHarness, signInitData, TEST_TENANT, testMethodContext } from '../../src/testing/index.mts';
import { emulateOidc } from '../support/oidc-emulator.mts';

const people = ['ada@example.com', 'bob@example.com'] as const;
const BOT = '123456:AAE-test-bot-token-abcdefghij';

runContract(methodContract, () => {
  const method = new FakeMethod();
  return methodHarness(method, testMethodContext(), {
    proof: async (n) => ({ token: method.issue({ subject: `person-${n}` }) }),
    forged: async () => ({ token: 'never-issued' }),
    startInput: { subject: 'person-9' },
  });
});

runContract(methodContract, () => {
  const method = new MagicLinkMethod();
  const ctx = testMethodContext();
  return methodHarness(method, ctx, {
    proof: async (n) => {
      await method.start({ email: people[n] }, ctx);
      const d = ctx.deliveries.at(-1);
      if (d?.kind !== 'magic-link') throw new Error('no link');
      return { token: d.url.split('/').at(-1) };
    },
    forged: async () => ({ token: 'A'.repeat(43) }),
    startInput: { email: 'start@example.com' },
  });
});

runContract(methodContract, () => {
  const method = new EmailOtpMethod();
  const ctx = testMethodContext();
  return methodHarness(method, ctx, {
    proof: async (n) => {
      await method.start({ email: people[n] }, ctx);
      const d = ctx.deliveries.at(-1);
      if (d?.kind !== 'email-otp') throw new Error('no code');
      return { email: people[n], code: d.code };
    },
    forged: async () => {
      await method.start({ email: 'forged@example.com' }, ctx);
      const d = ctx.deliveries.at(-1);
      const code = d?.kind === 'email-otp' ? d.code : '000000';
      return { email: 'forged@example.com', code: code === '000000' ? '000001' : '000000' };
    },
    startInput: { email: 'start@example.com' },
  });
});

runContract(methodContract, async () => {
  const method = new PasswordMethod({ N: 1024 });
  const ctx = testMethodContext();
  for (const p of people) ctx.store.passwords.set(`${TEST_TENANT}:${p}`, await hashPassword(`pw of ${p}`, method.config));
  return methodHarness(method, ctx, {
    proof: async (n) => ({ email: people[n], password: `pw of ${people[n]}` }),
    forged: async () => ({ email: people[0], password: 'wrong password' }),
  });
});

runContract(methodContract, () => {
  const method = new TelegramInitDataMethod({ botToken: BOT });
  const ctx = testMethodContext();
  const sign = (id: number, token = BOT): string =>
    signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id, first_name: 'Ada', language_code: 'de' }) }, token);
  return methodHarness(method, ctx, {
    proof: async (n) => ({ initData: sign(1000 + n) }),
    forged: async () => ({ initData: sign(1000, '999999:AAE-another-bot-token-abcdefghij') }),
  });
});

const GOOGLE = {
  issuer: 'https://accounts.google.com',
  clientId: 'client-1.apps.googleusercontent.com',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
};

runContract(methodContract, async () => {
  const emu = await emulateOidc(GOOGLE);
  const method = new GoogleMethod({ clientId: GOOGLE.clientId, clientSecret: 'secret' }, { fetch: emu.fetch });
  const ctx = testMethodContext();
  return methodHarness(method, ctx, {
    proof: async (n) => {
      const { redirect, carry } = await method.start({}, ctx);
      const code = emu.authorize(redirect ?? '', { sub: `g-${n}`, email: people[n], email_verified: true });
      return { code, state: carry?.state, carry };
    },
    forged: async () => {
      const { carry } = await method.start({}, ctx);
      return { code: 'stolen', state: 'another-state', carry };
    },
  });
});

const TELEGRAM = {
  issuer: 'https://oauth.telegram.org',
  clientId: '123456',
  tokenUrl: 'https://oauth.telegram.org/token',
  jwksUrl: 'https://oauth.telegram.org/.well-known/jwks.json',
};

runContract(methodContract, async () => {
  const emu = await emulateOidc({ ...TELEGRAM, alg: 'ES256' });
  // Telegram gives an opaque `sub` per sign-in; a counter makes each one new.
  let issued = 0;
  const method = new TelegramOidcMethod({ clientId: TELEGRAM.clientId }, { fetch: emu.fetch });
  const ctx = testMethodContext();
  return methodHarness(method, ctx, {
    proof: async (n) => ({ idToken: await emu.sign({ sub: `opaque-${n}-${(issued += 1)}`, id: 1000 + n, given_name: 'Ada' }) }),
    forged: async () => {
      const other = await emulateOidc({ ...TELEGRAM, alg: 'ES256' });
      return { idToken: await other.sign({ id: 1000 }) };
    },
  });
});

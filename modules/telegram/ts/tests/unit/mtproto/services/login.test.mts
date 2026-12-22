// The phone sign-in over the fake link. No test opens a connection to Telegram.
import { describe, expect, it } from 'vitest';
import { SETUP_METHODS } from '../../../../src/bots/services/setup/owner-link.mts';
import { connectLink, type GramJsClient, type GramJsLibrary, loadGramJs, LOGIN_METHODS, LoginError, loginSteps } from '../../../../src/mtproto/index.mts';
import { fakeLinks, type FakeLinkScript, fakeSignIn, telegramRefusal } from '../../../../src/testing/index.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

const APP = { apiId: 123, apiHash: 'app-hash' };
const PHONE = '+1 (202) 555-0143';

function steps(script: FakeLinkScript) {
  const fake = fakeLinks(script);
  return { fake, login: loginSteps(APP, fake) };
}

/** Reads the `LoginError` of a step. */
async function errorOf(work: Promise<unknown>): Promise<LoginError> {
  const err: unknown = await work.catch((e: unknown) => e);
  if (!(err instanceof LoginError)) throw new Error('the step did not fail with a LoginError');
  return err;
}

const toCode = { session: 's1', phone: PHONE, codeHash: 'h', code: '12345' };

describe('loginSteps', () => {
  it('signs an account in with a code, on one connection per step', async () => {
    const { fake, login } = steps(fakeSignIn());
    const { session, codeHash } = await login.start(PHONE);
    expect(await login.code({ session, phone: PHONE, codeHash, code: '12345' })).toEqual({ done: true, session: `${session}+`, me: { id: '7000001', username: 'fake_user', firstName: 'Fake' } });
    expect(fake.calls().map((c) => [c.method, c.session])).toEqual([
      ['auth.SendCode', 'fake-session'],
      ['auth.SignIn', session],
    ]);
    expect(fake.calls()[0]?.params).toMatchObject({ phoneNumber: '12025550143', apiId: 123, apiHash: 'app-hash' });
    expect(fake.links.map((l) => l.closed)).toEqual([true, true]);
  });

  it('asks for the password with its hint, and another instance finishes the sign-in', async () => {
    const script = fakeSignIn({ password: 'hunter2', hint: 'a hunter' });
    const { session, codeHash } = await steps(script).login.start(PHONE);
    const next = await steps(script).login.code({ session, phone: PHONE, codeHash, code: '12345' });
    expect(next).toEqual({ done: false, session: `${session}+`, hint: 'a hunter' });
    expect(await steps(script).login.password({ session: next.session, password: 'hunter2' })).toMatchObject({ done: true, me: { id: '7000001' } });
  });

  it('refuses a wrong code and a wrong password with a code for each', async () => {
    const { fake, login } = steps(fakeSignIn({ password: 'hunter2' }));
    expect((await errorOf(login.code({ ...toCode, code: '99999' }))).code).toBe('code_invalid');
    expect((await errorOf(login.password({ session: 's1', password: 'nope' }))).code).toBe('password_invalid');
    expect(fake.links.every((l) => l.closed)).toBe(true);
  });

  it.each([
    { name: 'PHONE_CODE_EXPIRED', code: 'code_expired' },
    { name: 'PHONE_NUMBER_UNOCCUPIED', code: 'sign_up_required' },
    { name: 'PHONE_NUMBER_BANNED', code: 'telegram_error' },
    { name: null, code: 'telegram_error' },
  ])('gives $code for the answer $name', async ({ name, code }) => {
    const { login } = steps({ 'auth.SignIn': telegramRefusal(name) });
    expect(await errorOf(login.code(toCode))).toMatchObject({ code, telegram: name, seconds: null });
  });

  it('gives the seconds of a flood wait', async () => {
    const { login } = steps({ 'auth.SendCode': telegramRefusal('FLOOD_WAIT', 420) });
    expect(await errorOf(login.start(PHONE))).toMatchObject({ code: 'flood_wait', seconds: 420 });
  });

  it('gives sign_up_required for a phone number without an account', async () => {
    const { login } = steps({ 'auth.SignIn': { className: 'auth.AuthorizationSignUpRequired' } });
    expect((await errorOf(login.code(toCode))).code).toBe('sign_up_required');
  });

  it('refuses a code that Telegram sends by email', async () => {
    const { login } = steps({ 'auth.SendCode': { className: 'auth.SentCode', type: { className: 'auth.SentCodeTypeEmailCode' }, phoneCodeHash: 'h' } });
    expect(await errorOf(login.start(PHONE))).toMatchObject({ code: 'telegram_error', telegram: 'auth.SentCodeTypeEmailCode' });
  });

  it('gives telegram_error when no connection opens', async () => {
    const login = loginSteps(APP, { connect: () => Promise.reject(telegramRefusal(null)) });
    expect(await errorOf(login.start(PHONE))).toMatchObject({ code: 'telegram_error', telegram: null });
  });

  it('puts no phone, code, password or session in an error', async () => {
    const { login } = steps(fakeSignIn({ password: 'hunter2' }));
    const errors = [await errorOf(login.code({ ...toCode, session: 'session-1', code: '99999' })), await errorOf(login.password({ session: 'session-1', password: 'wrong-pw' }))];
    const text = errors.map((e) => `${e.message} ${JSON.stringify(e.context)} ${String(e.cause)}`).join('\n');
    expect(text).not.toMatch(/99999|wrong-pw|session-1|5550143/);
  });

  it('signs a session out', async () => {
    const { fake, login } = steps(fakeSignIn());
    await login.signOut('s9');
    expect(fake.calls()).toEqual([{ method: 'auth.LogOut', params: {}, session: 's9' }]);
  });

  it('sends the password proof of GramJS and never the password', async () => {
    const lib = await loadGramJs();
    const make = (name: string, args: Record<string, unknown>): unknown => new (lib.Api[name] as new (a: Record<string, unknown>) => unknown)(args);
    const sent: { className: string; password?: { className: string; A: Buffer; M1: Buffer } }[] = [];
    const TelegramClient = class {
      session = { save: () => 'signed-in' };
      connect = async () => true;
      destroy = async () => undefined;
      async invoke(request: { className: string }) {
        sent.push(request);
        if (request.className === 'auth.CheckPassword') return { className: 'auth.Authorization', originalArgs: { user: make('User', { id: lib.toLong(5n) }) } };
        const algo = make('PasswordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow', { salt1: Buffer.alloc(8, 1), salt2: Buffer.alloc(8, 2), g: 3, p: TELEGRAM_PRIME });
        return { className: 'account.Password', originalArgs: { hasPassword: true, currentAlgo: algo, srp_B: Buffer.alloc(256, 0x55), srpId: lib.toLong(9n) } };
      }
    } as unknown as new (...args: unknown[]) => GramJsClient;
    const loader = async (): Promise<GramJsLibrary> => ({ ...lib, TelegramClient });
    expect(await loginSteps(APP, { loader }).password({ session: '', password: 'hunter2' })).toMatchObject({ done: true, session: 'signed-in', me: { id: '5' } });
    const proof = sent[1]?.password;
    expect([proof?.className, proof?.A.length, proof?.M1.length]).toEqual(['InputCheckPasswordSRP', 256, 32]);
    expect(Object.values(proof ?? {}).some((v) => Buffer.isBuffer(v) && v.includes('hunter2'))).toBe(false);
  });

  it.each([
    { packageName: 'telegram', warnings: 1 },
    { packageName: '@launchwrighthq/gramjs', warnings: 0 },
  ])('logs $warnings warnings for two sign-ins over $packageName', async ({ packageName, warnings }) => {
    const logger = recordingLogger();
    const lib = await loadGramJs();
    const TelegramClient = class {
      session = { save: () => '' };
      connect = async () => false;
      destroy = async () => undefined;
    } as unknown as new (...args: unknown[]) => GramJsClient;
    const login = loginSteps(APP, { logger, loader: async () => ({ ...lib, packageName, TelegramClient }) });
    await errorOf(login.start(PHONE));
    await errorOf(login.start(PHONE));
    const lines = logger.lines.filter((l) => l.level === 'warn');
    expect(lines.length).toBe(warnings);
    expect(lines.every((l) => JSON.stringify(l.fields).includes('@launchwrighthq/gramjs'))).toBe(true);
  });
});

describe('LOGIN_METHODS and SETUP_METHODS', () => {
  it.each([
    ['sign-in', LOGIN_METHODS],
    ['setup', SETUP_METHODS],
  ])('name %s classes that the schema of the vendored GramJS has', async (_name, methods) => {
    const lib = await loadGramJs();
    const loader = async (): Promise<GramJsLibrary> => ({
      ...lib,
      TelegramClient: class {
        session = { save: () => '' };
        connect = async () => true;
        invoke = async (request: { className: string }) => request.className;
      } as unknown as new (...args: unknown[]) => GramJsClient,
    });
    const link = await connectLink(APP, '', { loader });
    expect(await Promise.all(methods.map((m) => link.invoke<string>(m)))).toEqual(methods);
  });
});

/** The 2048-bit prime of the Telegram password check, the only one that GramJS accepts. */
const TELEGRAM_PRIME = Buffer.from(
  'c71caeb9c6b1c9048e6c522f70f13f73980d40238e3e21c14934d037563d930f48198a0aa7c14058229493d22530f4dbfa336f6e0ac925139543aed44cce7c3720fd51f69458705ac68cd4fe6b6b13abdc9746512969328454f18faf8c595f642477fe96bb2a941d5bcd1d4ac8cc49880708fa9b378e3c4f3a9060bee67cf9a4a4a695811051907e162753b56b0f6b410dba74d8a84b2a14b3144e0ef1284754fd17ed950d5965b4b9dd46582db1178d169c6bc465b0d6ff9ca3928fef5b9ae4e418fc15e83ebea0f87fa9ff5eed70050ded2849f47bf959d956850ce929851f0d8115f635b105ee2e4e15d04b2454bf6f4fadf034b10403119cd8e3b92fcc5b',
  'hex',
);

// `lw tg account` over a fake sign-in: the prompts, the operator keys, and no secret in any line.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TgPorts } from '../../../src/commands/tg-ports.mts';
import { tgCommand } from '../../../src/index.mts';
import { type FakeLinks, fakeLinks, type FakeLinkScript, type FakeSignIn, fakeSignIn, telegramRefusal } from '../../../src/testing/index.mts';

const PHONE = '+1 555 0100';
const PASSWORD = 'pass-sekret';
const USER_ID = '7000001';
const APPS = { TELEGRAM_APP0_ID: '1', TELEGRAM_APP0_HASH: 'hash-sekret', TELEGRAM_APP1_ID: '2', TELEGRAM_APP1_HASH: 'hash-sekret' };
const SESSION_KEY = 'TELEGRAM_ACCOUNT_MAIN_SESSION';
const KEYS = { TELEGRAM_ACCOUNT_MAIN_APP: 'app1', TELEGRAM_ACCOUNT_MAIN_USER_ID: USER_ID, [SESSION_KEY]: 'session-sekret' };

let out: string[];
let err: string[];
let hidden: string[];
let env: Record<string, string>;
let files: Set<string>;
let links: FakeLinks;

beforeEach(() => {
  out = [];
  err = [];
  hidden = [];
  env = {};
  files = new Set();
  links = fakeLinks(fakeSignIn());
});

interface Run {
  answers?: string[];
  signIn?: FakeSignIn;
  script?: FakeLinkScript;
  keys?: Record<string, string>;
  /** The key whose write fails. */
  failsAt?: string;
}

function account(args: string[], { answers = [], signIn = {}, script = {}, keys = {}, failsAt }: Run = {}): Promise<number> {
  links = fakeLinks({ ...fakeSignIn(signIn), ...script });
  Object.assign(env, keys);
  const next = async (): Promise<string> => answers.shift() ?? '';
  const ports: Partial<TgPorts> = {
    connect: links.connect,
    login: { connect: links.connect, passwordProof: links.passwordProof },
    prompts: () => ({
      ask: next,
      askHidden: (question) => {
        hidden.push(question);
        return next();
      },
    }),
    envWriter: {
      set: async (file, key, value) => {
        if (key === failsAt) throw new LaunchwrightError('test.write', 'disk full');
        files.add(file);
        env[key] = value;
      },
      unset: async (_file, key) => {
        delete env[key];
      },
    },
  };
  return tgCommand.run(['account', ...args], { cwd: '/project', envValues: APPS, runKeys: { values: { ...env } }, out: (l) => void out.push(l), err: (l) => void err.push(l), ports });
}

const methods = (): string[] => links.calls().map((c) => c.method);

function expectNoSecret(...more: string[]): void {
  const printed = [...out, ...err].join('\n');
  for (const secret of [PHONE, '12345', PASSWORD, USER_ID, 'fake-session', 'session-sekret', 'hash-sekret', ...more]) expect(printed).not.toContain(secret);
}

/** Runs a command that fails with exit 1 and an error line that holds `text`. */
async function expectFailure(run: Promise<number>, text: string): Promise<void> {
  err.length = 0;
  expect(await run).toBe(1);
  expect(err.join('\n')).toContain(text);
}

describe('lw tg account', () => {
  it('signs the owner in and writes the three keys to .env.ci, with no value in a line', async () => {
    expect(await account(['add', 'main', '--app', 'app1'], { answers: [PHONE, '12345'] })).toBe(0);
    expect(Object.keys(env)).toEqual(['TELEGRAM_ACCOUNT_MAIN_APP', 'TELEGRAM_ACCOUNT_MAIN_USER_ID', SESSION_KEY]);
    expect(env).toMatchObject({ TELEGRAM_ACCOUNT_MAIN_APP: 'app1', TELEGRAM_ACCOUNT_MAIN_USER_ID: USER_ID, [SESSION_KEY]: expect.stringContaining('fake-session') });
    expect([...files]).toEqual(['.env.ci']);
    expect(out.at(-1)).toBe('Owner account main is signed in under app1');
    expectNoSecret();
  });

  it('asks again for a wrong code and a wrong password, and hides the password', async () => {
    expect(await account(['add', 'main'], { signIn: { password: PASSWORD, hint: 'pet' }, answers: [PHONE, '00000', '12345', 'bad', PASSWORD] })).toBe(0);
    expect(hidden).toEqual(['Password (hint: pet): ', 'Password (hint: pet): ']);
    expect(env['TELEGRAM_ACCOUNT_MAIN_APP']).toMatch(/^app[01]$/);
    expectNoSecret();
  });

  it('gives up after three wrong codes and writes nothing', async () => {
    await expectFailure(account(['add', 'main'], { answers: [PHONE, '1', '2', '3', '12345'] }), 'code_invalid');
    expect(env).toEqual({});
  });

  it('signs the new session out and removes the written keys when a write fails', async () => {
    await expectFailure(account(['add', 'main'], { answers: [PHONE, '12345'], failsAt: SESSION_KEY }), 'disk full');
    expect(methods().at(-1)).toBe('auth.LogOut');
    expect(env).toEqual({});
  });

  it('keeps the first error, removes the keys and warns when the sign-out fails too', async () => {
    const run = account(['add', 'main'], { answers: [PHONE, '12345'], failsAt: SESSION_KEY, script: { 'auth.LogOut': telegramRefusal(null) } });
    await expectFailure(run, 'disk full');
    expect(err.join('\n')).toContain('A session of main with full access to the account can still be alive.');
    expect(env).toEqual({});
    expectNoSecret();
  });

  it('asks Telegram for no code when the project cannot store the keys', async () => {
    await expectFailure(account(['add', 'main'], { answers: [PHONE, '12345'], failsAt: 'TELEGRAM_ACCOUNT_MAIN_APP' }), 'disk full');
    expect(links.links).toEqual([]);
  });

  it('refuses a label that exists, a wrong label, an unknown app and a project without an app', async () => {
    await expectFailure(account(['add', 'main'], { keys: KEYS }), 'telegram.account.exists');
    await expectFailure(account(['add', 'Main_1']), 'telegram.account.label');
    expect(await account(['add', 'spare', '--app', 'app7'])).toBe(2);
    expect(err).toContain('--app app7 is not set; the env has app0, app1');
    expect(links.links).toEqual([]);
  });

  it('lists the accounts without a connection, and names a missing key', async () => {
    expect(await account(['list'], { keys: { ...KEYS, TELEGRAM_ACCOUNT_SPARE_APP: 'app0' } })).toBe(0);
    expect(out).toEqual(['main app1 complete', 'spare app0 incomplete: TELEGRAM_ACCOUNT_SPARE_USER_ID, TELEGRAM_ACCOUNT_SPARE_SESSION not set']);
    expect(links.links).toEqual([]);
    expectNoSecret();
  });

  it('checks a session, and refuses one of another account', async () => {
    expect(await account(['check', 'main'], { keys: KEYS })).toBe(0);
    expect(out[0]).toContain('main: the session works');
    expect(links.links[0]?.closed).toBe(true);
    await expectFailure(account(['check', 'main'], { signIn: { user: { id: 9n } } }), 'telegram.account.other');
    await expectFailure(account(['check', 'main'], { script: { 'users.GetUsers': telegramRefusal('AUTH_KEY_UNREGISTERED') } }), 'telegram.account.session');
    expectNoSecret();
  });

  it('signs an account out and removes its keys, also when the session ended before', async () => {
    expect(await account(['rm', 'main'], { keys: KEYS })).toBe(0);
    expect(methods()).toEqual(['auth.LogOut']);
    expect(env).toEqual({});
    expect(await account(['rm', 'main'], { keys: KEYS, script: { 'auth.LogOut': telegramRefusal('AUTH_KEY_UNREGISTERED') } })).toBe(0);
    expect(env).toEqual({});
    expectNoSecret();
  });

  it('removes an account without a user id, and signs it out', async () => {
    expect(await account(['rm', 'main'], { keys: { TELEGRAM_ACCOUNT_MAIN_APP: 'app1', [SESSION_KEY]: 'session-sekret' } })).toBe(0);
    expect(methods()).toEqual(['auth.LogOut']);
    expect(env).toEqual({});
  });

  it('removes a session without its app, and says that it can still be alive', async () => {
    expect(await account(['rm', 'main'], { keys: { [SESSION_KEY]: 'session-sekret' } })).toBe(0);
    expect(links.links).toEqual([]);
    expect(out[0]).toContain('can still be alive');
    expect(env).toEqual({});
    expectNoSecret();
  });

  it('keeps the keys when Telegram gives no answer to the sign-out', async () => {
    await expectFailure(account(['rm', 'main'], { keys: KEYS, script: { 'auth.LogOut': telegramRefusal(null) } }), 'telegram_error');
    expect(env).toEqual(KEYS);
  });

  it('exits 2 for an unknown verb or a missing label', async () => {
    expect(await account([])).toBe(2);
    expect(await account(['nope'])).toBe(2);
    expect(await account(['check'])).toBe(2);
  });

  it('needs no booted app', () => {
    expect(tgCommand.subcommands.account.app).toBe('none');
    expect(tgCommand.subcommands.setup.app).toBe('none');
  });
});

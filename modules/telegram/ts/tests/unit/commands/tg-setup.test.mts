// `lw tg setup` over a scripted BotFather: the dry run, each step, the receipt, the resume and the stops.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TgPorts, TgProjectOptions } from '../../../src/commands/tg-ports.mts';
import { tgCommand } from '../../../src/index.mts';
import { FAKE_API_URL, telegramRefusal } from '../../../src/testing/index.mts';
import { flood, OWNER_ID, ScriptedBotFather, skipClock } from '../../support/botfather.mts';

const SESSION = 'owner-session-sekret';
const ACCOUNT = { TELEGRAM_ACCOUNT_MAIN_APP: 'app0', TELEGRAM_ACCOUNT_MAIN_USER_ID: String(OWNER_ID), TELEGRAM_ACCOUNT_MAIN_SESSION: SESSION };
const APPS = { TELEGRAM_APP0_ID: '1', TELEGRAM_APP0_HASH: 'hash-sekret' };

const SETUP = {
  name: 'Acme',
  inline: 'Search Acme',
  groups: false,
  groupPrivacy: false,
  mainApp: 'https://acme.example/app',
  privacyUrl: 'https://acme.example/privacy',
  descriptionPicture: 'art/picture.png',
  previews: ['art/one.png', 'art/two.mp4'],
  splash: { icon: 'art/icon.svg', colour: '#112233' },
  app: { shortName: 'play', title: 'Acme Play', description: 'Play Acme', photo: 'art/app.png', url: 'https://acme.example/play' },
};

let root: string;
let father: ScriptedBotFather;
let clock: ReturnType<typeof skipClock>;
let env: Record<string, string>;
let out: string[];
let err: string[];
let asked: string[];
let typed: string;

beforeEach(async () => {
  root = await tmpDir();
  await mkdir(join(root, 'art'));
  for (const file of ['picture.png', 'one.png', 'two.mp4', 'icon.svg', 'app.png']) await writeFile(join(root, 'art', file), file);
  father = new ScriptedBotFather();
  clock = skipClock();
  env = {};
  out = [];
  err = [];
  asked = [];
  typed = 'acme_bot';
});

interface Run {
  setup?: object;
  envName?: string;
  keys?: Record<string, string>;
}

function options({ setup = SETUP, envName = 'local', keys = ACCOUNT }: Run): TgProjectOptions {
  const ports: Partial<TgPorts> = {
    connect: father.links.connect,
    fetch: father.api.fetch,
    clock,
    random: () => 0.5,
    probe: async () => ({ duration: 3, width: 640, height: 360, sound: false }),
    prompts: () => ({
      ask: async (question) => {
        asked.push(question);
        return typed;
      },
      askHidden: async () => '',
    }),
    envWriter: {
      set: async (file, key, value) => {
        env[`${file} ${key}`] = value;
      },
      unset: async () => undefined,
    },
  };
  return {
    cwd: root,
    env: envName,
    envFile: `.env.${envName}`,
    envValues: { ...APPS, ...(env[`.env.${envName} TELEGRAM_BOT_TOKEN`] ? { TELEGRAM_BOT_TOKEN: env[`.env.${envName} TELEGRAM_BOT_TOKEN`] } : {}) },
    runKeys: { values: keys },
    config: { telegram: { apiUrl: FAKE_API_URL, bots: { acme: { username: '@acme_bot', setup } } } },
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
    ports,
  };
}

const lwTg = (args: string[], run: Run = {}): Promise<number> => tgCommand.run(['setup', ...args], options(run));
const receipt = async (envName = 'local') => JSON.parse(await readFile(join(root, 'infra/telegram', envName, 'acme.json'), 'utf8')) as { username: string; steps: Record<string, { values: object; files: object; at: string }> };
const states = (): string[] => out.flatMap((l) => /^ {2}\[(\w+)\] ([\w-]+)/.exec(l)?.slice(1, 3).join(' ') ?? []);
const ALL = ['create', 'token', 'inline', 'groups', 'group-privacy', 'main-app', 'privacy-link', 'description-picture', 'previews', 'splash', 'app'];

/** Runs a command that fails with exit 1 and an error line that holds `text`. */
async function expectFailure(run: Promise<number>, text: string): Promise<void> {
  err.length = 0;
  expect(await run).toBe(1);
  expect(err.join('\n')).toContain(text);
}

describe('lw tg setup', () => {
  it('prints each step in a dry run, opens no connection and calls no Bot API', async () => {
    expect(await lwTg(['acme'])).toBe(0);
    expect(states()).toEqual(ALL.map((s) => `open ${s}`));
    expect(out.join('\n')).toContain('url "https://acme.example/privacy"');
    expect(father.links.links).toEqual([]);
    expect(father.api.calls).toEqual([]);
    expect(env).toEqual({});
  });

  it('says that a step without a value in config is skipped', async () => {
    await lwTg(['acme'], { setup: { groups: true } });
    expect(out).toContain('  [skipped] privacy-link (no value in telegram.bots.acme.setup.privacyUrl)');
    expect(states().filter((s) => s.startsWith('open'))).toEqual(['open token', 'open groups']);
  });

  it('makes the bot, sets every step in order and writes the token and a receipt without a secret', async () => {
    expect(await lwTg(['acme', '--apply'])).toBe(0);
    expect(err).toEqual([]);
    expect(states()).toEqual(ALL.map((s) => `set ${s}`));
    const bot = father.bots.get('acme_bot');
    expect(bot?.settings).toMatchObject({ inline: 'Search Acme', groups: 'off', privacy: 'off', mainApp: SETUP.mainApp, privacyUrl: SETUP.privacyUrl, picture: 'picture.png', splash: '#112233' });
    expect(bot?.apps).toEqual(['play']);
    expect(father.heard.filter((h) => h.startsWith('<'))).toEqual(['<picture.png>', '<preview one.png>', '<preview two.mp4>', '<icon.svg>', '<app.png>']);
    expect(env).toEqual({ '.env.local TELEGRAM_BOT_TOKEN': bot?.token });

    const saved = await receipt();
    expect(Object.keys(saved.steps)).toEqual(ALL);
    expect(saved.steps['splash']).toMatchObject({ values: { colour: '#112233' }, files: { 'art/icon.svg': expect.stringMatching(/^[0-9a-f]{64}$/) } });
    const printed = [...out, JSON.stringify(saved)].join('\n');
    for (const secret of [bot?.token as string, SESSION, 'hash-sekret', String(OWNER_ID)]) expect(printed).not.toContain(secret);
    expect(father.links.links.every((l) => l.closed)).toBe(true);
  });

  it('stops at a flood wait that answers a menu button', async () => {
    father.add('acme_bot');
    father.instead.set('[Edit Bot]', 'Sorry, too many attempts. Please try again in 90 seconds.');
    expect(await lwTg(['acme', '--apply', '--step', 'privacy-link'])).toBe(1);
    expect([...out, ...err].join('\n')).toContain('BotFather asks for a wait of 90 s');
    expect(father.heard.at(-1)).toBe('[Edit Bot]');
  });

  it('shows no part of a token that the cut of a long reply splits', async () => {
    father.add('acme_bot');
    const secret = 'S'.repeat(35);
    father.instead.set('/mybots', `${'x'.repeat(280)} 123456:${secret}`);
    expect(await lwTg(['acme', '--apply', '--step', 'privacy-link'])).toBe(1);
    expect([...out, ...err].join('\n')).not.toContain('123456:SSS');
  });

  it('presses the button of a username that BotFather writes in another case', async () => {
    father.add('Acme_Bot');
    expect(await lwTg(['acme', '--apply', '--step', 'privacy-link'])).toBe(0);
    expect(father.heard).toContain('[@Acme_Bot]');
  });

  it('presses no button of a bot whose username starts with the wanted one', async () => {
    father.add('acme_bot2');
    expect(await lwTg(['acme', '--apply', '--step', 'privacy-link'])).toBe(1);
    expect(father.heard).toEqual(['/mybots']);
  });

  it('leaves only the receipt in its folder', async () => {
    father.add('acme_bot');
    await lwTg(['acme', '--apply', '--step', 'privacy-link']);
    expect(await readdir(join(root, 'infra/telegram/local'))).toEqual(['acme.json']);
  });

  it.each([
    ['an absolute receiptsDir', { receiptsDir: '/var/receipts' }],
    ['a receiptsDir outside the project', { receiptsDir: '../receipts' }],
    ['a bot name with a path', { bots: { '../../acme': { username: 'acme_bot' } } }],
  ])('refuses a config with %s', async (_what, telegram) => {
    expect(await tgCommand.run(['setup', 'acme'], { ...options({}), config: { telegram } })).toBe(1);
    expect(err.join('\n')).toContain('telegram.setup.config');
  });

  it('waits 2 to 6 seconds between two messages', async () => {
    await lwTg(['acme', '--apply', '--step', 'create']);
    expect(clock.sleeps.filter((ms) => ms === 4000)).toHaveLength(3);
  });

  it('opens nothing on a second run, and only the changed step after a config change', async () => {
    await lwTg(['acme', '--apply']);
    father.heard.length = 0;
    const opened = father.links.links.length;
    out.length = 0;
    expect(await lwTg(['acme', '--apply'])).toBe(0);
    expect(states()).toEqual(ALL.map((s) => `done ${s}`));
    expect(father.links.links).toHaveLength(opened);

    out.length = 0;
    await lwTg(['acme', '--apply'], { setup: { ...SETUP, privacyUrl: 'https://acme.example/new' } });
    expect(states().filter((s) => !s.startsWith('done'))).toEqual(['set privacy-link']);
    expect(father.bots.get('acme_bot')?.settings['privacyUrl']).toBe('https://acme.example/new');
  });

  it('changes the fields of a named app that exists, and refuses another short name', async () => {
    await lwTg(['acme', '--apply']);
    father.heard.length = 0;
    await lwTg(['acme', '--apply', '--step', 'app'], { setup: { ...SETUP, app: { ...SETUP.app, title: 'New title' } } });
    expect(father.heard).toEqual(['/mybots', '/myapps', '[play @acme_bot]', '[Edit Title]', 'New title']);
    out.length = 0;
    expect(await lwTg(['acme', '--step', 'app'], { setup: { ...SETUP, app: { ...SETUP.app, shortName: 'other' } } })).toBe(1);
    expect(states()).toEqual(['blocked app']);
  });

  it('stops at an unexpected reply without its token, and goes on from the printed command', async () => {
    const leaked = `999999:${'Z'.repeat(35)}`;
    father.instead.set('https://acme.example/privacy', `Sorry, wrong. ${leaked}`);
    expect(await lwTg(['acme', '--apply'])).toBe(1);
    expect(states().at(-1)).toBe('failed privacy-link');
    expect(out.join('\n')).toContain('Sorry, wrong.');
    expect(out.join('\n')).not.toContain(leaked);
    expect(err).toEqual(['Continue with: lw --env local tg setup acme --account main --apply --from privacy-link']);
    expect(Object.keys((await receipt()).steps)).toEqual(ALL.slice(0, 6));

    out.length = 0;
    expect(await lwTg(['acme', '--account', 'main', '--apply', '--from', 'privacy-link'])).toBe(0);
    expect(states()).toEqual(ALL.slice(6).map((s) => `set ${s}`));
    expect(Object.keys((await receipt()).steps)).toEqual(ALL);
  });

  it('stops when BotFather stays silent', async () => {
    father.instead.set('/newbot', telegramRefusal('BOT_RESPONSE_TIMEOUT'));
    expect(await lwTg(['acme', '--apply'])).toBe(1);
    expect(states()).toEqual(['failed create']);
  });

  it('waits a flood of 60 seconds or less, and stops at a longer one', async () => {
    father.instead.set('/newbot', flood(30));
    expect(await lwTg(['acme', '--apply', '--step', 'create'])).toBe(0);
    expect(clock.sleeps).toContain(30_000);

    father = new ScriptedBotFather();
    father.instead.set('/newbot', 'Sorry, too many attempts. Please try again in 40 seconds.');
    await writeFile(join(root, 'infra/telegram/local/acme.json'), JSON.stringify({ bot: 'acme', username: 'other_bot', steps: {} }));
    expect(await lwTg(['acme', '--apply', '--step', 'create'])).toBe(0);
    expect(clock.sleeps).toContain(40_000);

    father = new ScriptedBotFather();
    father.instead.set('/newbot', flood(61));
    expect(await lwTg(['acme', '--apply', '--step', 'create'])).toBe(1);
    expect(clock.sleeps).not.toContain(61_000);
    expect(err.at(-1)).toContain('--apply --step create');
  });

  it('stops before a change when the account does not own the bot', async () => {
    father.add('another_bot');
    expect(await lwTg(['acme', '--apply', '--from', 'groups'])).toBe(1);
    expect(states()).toEqual(['failed groups']);
    expect(out.join('\n')).toContain('does not own @acme_bot');
    expect(father.heard).toEqual(['/mybots']);
  });

  it('makes no bot for an account that owns 20', async () => {
    for (let i = 0; i < 20; i++) father.add(`bot_${i}`, 300_000 + i);
    expect(await lwTg(['acme', '--apply'])).toBe(1);
    expect(father.heard).toEqual(['/mybots']);
    expect(out.join('\n')).toContain('owns 20 bots');
  });

  it('asks for the username before it changes a deployed environment, and before it connects', async () => {
    typed = 'wrong_bot';
    await expectFailure(lwTg(['acme', '--apply'], { envName: 'production' }), 'telegram.setup.confirm');
    expect(father.links.links).toEqual([]);
    typed = '@Acme_Bot';
    expect(await lwTg(['acme', '--apply'], { envName: 'production' })).toBe(0);
    expect(asked).toHaveLength(2);
    expect(Object.keys(env)).toEqual(['.env.production TELEGRAM_BOT_TOKEN']);
    expect((await receipt('production')).username).toBe('acme_bot');
  });

  it('blocks a step whose file is missing, and the splash screen of a bot without a Main Mini App', async () => {
    expect(await lwTg(['acme'], { setup: { descriptionPicture: 'art/none.png', splash: SETUP.splash } })).toBe(1);
    expect(states()).toEqual(expect.arrayContaining(['blocked description-picture', 'blocked splash']));
  });

  it('names the accounts when none is chosen, and tells how to add the first one', async () => {
    const two = { ...ACCOUNT, TELEGRAM_ACCOUNT_SPARE_APP: 'app0', TELEGRAM_ACCOUNT_SPARE_USER_ID: '2', TELEGRAM_ACCOUNT_SPARE_SESSION: 's' };
    expect(await lwTg(['acme'], { keys: two })).toBe(0);
    expect(out[0]).toContain('owner account not chosen');
    await expectFailure(lwTg(['acme', '--apply'], { keys: two }), 'main, spare');
    await expectFailure(lwTg(['acme', '--apply'], { keys: {} }), 'lw tg account add <label>');
    await expectFailure(lwTg(['acme', '--apply', '--account', 'spare'], { keys: two }), 'telegram.account.other');
  });

  it('refuses a wrong flag with exit 2, and an unknown bot', async () => {
    expect(await lwTg(['acme', '--step', 'nope'])).toBe(2);
    expect(await lwTg(['acme', '--step', 'app', '--from', 'app'])).toBe(2);
    expect(await lwTg([])).toBe(2);
    await expectFailure(lwTg(['ghost']), 'telegram.command.bot');
  });
});

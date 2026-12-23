// The navigator through the router: navigation, the back stack, guards, redirects, the fallback,
// the default start and help, deep links, prompts, and the terse command helper.
import { describe, expect, it } from 'vitest';
import * as pkg from '@launchwrighthq/telegram';
import * as engine from '@launchwrighthq/telegram/engine';
import { command, defineRouter } from '../../../../src/engine/services/navigator.mts';
import { buttons, link, redirect, route } from '../../../../src/engine/services/screen.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../../support/harness.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

type Keyboard = Array<Array<{ text: string; callback_data: string }>>;

const ADMIN = { id: ADMIN_ID, is_bot: false, first_name: 'Root', language_code: 'en' };
const NAV_KEY = `s:${BOT_A.id}:${TEST_USER.id}:${TEST_USER.id}:nav`;

function keyboardOf(call: Record<string, unknown> | undefined): Keyboard {
  return ((call?.reply_markup as { inline_keyboard?: Keyboard })?.inline_keyboard ?? []) as Keyboard;
}

/** The callback data of the button with this text in the last message or edit. */
function dataOf(h: ReturnType<typeof harness>, text: string): string {
  const last = [...h.api.calls].reverse().find((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && c.params.reply_markup !== undefined);
  const found = keyboardOf(last?.params)
    .flat()
    .find((b) => b.text === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found.callback_data;
}

function labels(call: Record<string, unknown> | undefined): string[] {
  return keyboardOf(call)
    .flat()
    .map((b) => b.text);
}

const panel = defineRouter({
  name: 'panel',
  home: 'home',
  routes: [
    route('home', { view: () => ({ text: 'Home', rows: [[link('My bots', 'bots'), link('Usage', 'usage')], [link('Broken', 'ghost')]] }) }),
    route('bots', { view: () => ({ text: 'Your bots', rows: [[link('news', 'bots/1')]] }) }),
    route('bots/:id', { view: (_ctx, { params }) => ({ text: `Bot ${params.id}` }) }),
    route('usage', { access: 'admin', view: () => ({ text: 'Usage report' }) }),
    route('secret', { load: () => redirect('home'), view: () => ({ text: 'never' }) }),
    route('ask', { prompt: true, view: () => ({ text: 'Your name?' }), onText: async (ctx, { text }) => void (await ctx.reply(`Hi ${text.trim()}`)) }),
    route('*', { view: (_ctx, { params }) => ({ text: `No screen ${params.path}` }) }),
  ],
  commands: { start: 'home', mybots: 'bots', usage: 'usage', ask: 'ask', secret: 'secret' },
});

async function boot(from = TEST_USER) {
  const h = harness({ features: [panel] });
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.command('start', '', { from }));
  return { h, bot };
}

async function tap(h: ReturnType<typeof harness>, bot: Awaited<ReturnType<typeof h.registry.get>>, text: string, from = TEST_USER): Promise<void> {
  await h.runtime.process(bot!, makeUpdate.callback(dataOf(h, text), { messageId: 1001, from }));
}

describe('navigator (through the router)', () => {
  it('renders the home screen for the start command', async () => {
    const { h } = await boot();
    const sent = h.api.callsOf('sendMessage').at(-1)!;
    expect(sent.text).toBe('Home');
    expect(labels(sent)).toEqual(['My bots', 'Usage', 'Broken']);
  });

  it('edits one message in place on a link tap', async () => {
    const { h, bot } = await boot();
    const sends = h.api.callsOf('sendMessage').length;
    await tap(h, bot, 'My bots');
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ message_id: 1001, text: 'Your bots' });
    expect(h.api.callsOf('sendMessage').length).toBe(sends);
  });

  it('grows the navigation stack on a link tap', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, 'My bots');
    expect(await h.sessions.get<{ stack: string[] }>(NAV_KEY)).toMatchObject({ stack: ['home', 'bots'] });
  });

  it('passes path params to the route view', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, 'My bots');
    await tap(h, bot, 'news');
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'Bot 1' });
  });

  it('shows Back and Home past the first screen', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, 'My bots');
    expect(labels(h.api.callsOf('editMessageText').at(-1))).toEqual(['news', '‹ Back', '⌂ Home']);
  });

  it('pops the stack on a Back tap', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, 'My bots');
    await tap(h, bot, 'news');
    await tap(h, bot, '‹ Back');
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'Your bots' });
    expect(await h.sessions.get<{ stack: string[] }>(NAV_KEY)).toMatchObject({ stack: ['home', 'bots'] });
  });

  it('resets to home on a Home tap', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, 'My bots');
    await tap(h, bot, 'news');
    await tap(h, bot, '⌂ Home');
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'Home' });
    expect(await h.sessions.get<{ stack: string[] }>(NAV_KEY)).toMatchObject({ stack: ['home'] });
  });

  it('denies a guarded route and renders no body', async () => {
    const { h, bot } = await boot();
    const edits = h.api.callsOf('editMessageText').length;
    await tap(h, bot, 'Usage');
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'You cannot do this.', show_alert: true });
    expect(h.api.callsOf('editMessageText').length).toBe(edits);
    expect(await h.sessions.get<{ stack: string[] }>(NAV_KEY)).toMatchObject({ stack: ['home'] });
  });

  it('allows a guarded route for an admin', async () => {
    const { h, bot } = await boot(ADMIN);
    await tap(h, bot, 'Usage', ADMIN);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'Usage report' });
  });

  it('renders the redirect target from a load', async () => {
    const { h, bot } = await boot();
    await h.runtime.process(bot, makeUpdate.command('secret'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'Home' });
  });

  it('renders the fallback route for an unknown path', async () => {
    const { h, bot } = await boot();
    await tap(h, bot, 'Broken');
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'No screen ghost' });
  });

  it('falls back to a new message when the edit is refused', async () => {
    const { h, bot } = await boot();
    const sends = h.api.callsOf('sendMessage').length;
    h.api.fail('editMessageText', { error_code: 400, description: 'Bad Request: message to edit not found' });
    await tap(h, bot, 'My bots');
    expect(h.api.callsOf('sendMessage').length).toBe(sends + 1);
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'Your bots' });
  });

  it('opens a deep-linked screen from the start payload', async () => {
    const h = harness({ features: [panel] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('start', 'bots_1'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'Bot 1' });
  });

  it('sends an unknown payload to the home screen', async () => {
    const h = harness({ features: [panel] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('start', 'zzz'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'Home' });
  });

  it('lists the visible commands for help', async () => {
    const { h, bot } = await boot();
    await h.runtime.process(bot, makeUpdate.command('help'));
    const text = String(h.api.callsOf('sendMessage').at(-1)?.text);
    expect(text).toContain('/mybots');
    expect(text).not.toContain('/usage');
  });

  it('routes a text reply to the screen prompt', async () => {
    const { h, bot } = await boot();
    await h.runtime.process(bot, makeUpdate.command('ask'));
    await h.runtime.process(bot, makeUpdate.message('Ada'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'Hi Ada' });
  });
});

describe('navigator (terse command)', () => {
  it('builds a one-screen menu from labels', async () => {
    const menu = command('/menu', buttons(['Rotate', 'Disable', 'Delete']));
    const h = harness({ features: [menu] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('menu'));
    const sent = h.api.callsOf('sendMessage').at(-1)!;
    expect(sent.text).toBe('Menu');
    expect(labels(sent)).toEqual(['Rotate', 'Disable', 'Delete']);
  });
});

describe('router exports', () => {
  it('exposes the router api from the package and the engine subpath', () => {
    expect(typeof pkg.defineRouter).toBe('function');
    expect(typeof pkg.command).toBe('function');
    expect(engine.defineRouter).toBe(pkg.defineRouter);
    expect(engine.route).toBe(pkg.route);
    expect(engine.link).toBe(pkg.link);
    expect(engine.buttons).toBe(pkg.buttons);
  });
});

describe('a refused screen', () => {
  it('is logged, and shows no text when refusals are silent', async () => {
    const log = recordingLogger();
    const h = harness({ features: [panel], log, refusals: 'silent' });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('usage'));
    expect(h.api.callsOf('sendMessage')).toEqual([]);
    await h.runtime.process(bot, makeUpdate.command('start'));
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'Usage'), { messageId: 1001 }));
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([{ callback_query_id: expect.any(String) }]);
    const refused = log.lines.filter((l) => l.message === 'telegram.access.refused');
    expect(refused.map((l) => l.fields)).toEqual([1, 2].map(() => ({ botId: BOT_A.id, userId: TEST_USER.id, chatId: TEST_USER.id, entry: 'route', name: 'usage' })));
  });
});

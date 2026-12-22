// The router: commands, button taps, message handlers by priority, update handlers, middlewares, and
// one access policy for the gate, the menu and /help.
import { describe, expect, it } from 'vitest';
import { defineFeature, FeatureRegistry, menuFor } from '../../../../src/engine/services/feature.mts';
import { DefaultAccessPolicy } from '../../../../src/engine/services/access.mts';
import { parseCommand } from '../../../../src/engine/services/router.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../../support/harness.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

const admin = { ...TEST_USER, id: ADMIN_ID };

function features(log: string[]) {
  return [
    defineFeature({
      name: 'core',
      middlewares: [
        async (ctx, next) => {
          log.push(`mw:${ctx.kind}`);
          await next();
        },
      ],
      commands: {
        start: async (ctx) => {
          log.push(`start:${ctx.command?.args}`);
          await ctx.reply(ctx.t('cmd.start'), { keyboard: [[{ text: 'Go', action: 'core:go', args: ['a:b'] }]] });
        },
        help: async (ctx) => {
          await ctx.reply((await ctx.help()).join('\n'));
        },
      },
      actions: {
        'core:go': async (ctx) => {
          log.push(`go:${ctx.callback?.args.join(',')}`);
          await ctx.answer('ok');
        },
      },
      help: [{ key: 'help.start', priority: 1 }],
      menu: [{ command: 'start', description: 'cmd.start', priority: 1 }],
      messages: [
        {
          priority: 20,
          run: (ctx) => {
            log.push(`echo:${ctx.text}`);
          },
        },
      ],
    }),
    defineFeature({
      name: 'admin',
      access: 'admin',
      commands: { stats: (ctx) => void log.push(`stats:${ctx.userId}`) },
      actions: { 'admin:wipe': (ctx) => void log.push(`wipe:${ctx.userId}`) },
      help: [{ key: 'help.stats', priority: 2 }],
      menu: [{ command: 'stats', description: 'cmd.admin', priority: 2 }],
      messages: [
        {
          priority: 5,
          run: async (ctx, next) => {
            log.push('admin-sees-text');
            await next();
          },
        },
      ],
    }),
    defineFeature({
      name: 'members',
      updates: { my_chat_member: (ctx) => void log.push(`member:${ctx.update.my_chat_member?.new_chat_member.status}`) },
    }),
  ];
}

async function run(h: ReturnType<typeof harness>, update: ReturnType<typeof makeUpdate.message>): Promise<void> {
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, update);
}

const PHOTO = { message_id: 7, date: 1, chat: { id: TEST_USER.id, type: 'private' as const }, from: TEST_USER, photo: [{ file_id: 'p1' }] };

describe('router', () => {
  it('parses commands with a bot name and arguments', () => {
    expect(parseCommand('/start ref_1')).toEqual({ name: 'start', args: 'ref_1' });
    expect(parseCommand('/Stats@brand_bot  a b ')).toEqual({ name: 'stats', bot: 'brand_bot', args: 'a b' });
    expect(parseCommand('hello')).toBeNull();
  });

  it('runs middlewares, then the command, and sends through the sender with a coded keyboard', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.command('start', 'ref_1'));
    expect(log).toEqual(['mw:message', 'start:ref_1']);
    const [sent] = h.api.callsOf('sendMessage');
    expect(sent).toMatchObject({ chat_id: TEST_USER.id, text: 'Start', reply_markup: { inline_keyboard: [[{ text: 'Go', callback_data: 'core:go:a%3Ab' }]] } });
  });

  it('routes a tap to its action with the arguments decoded', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.callback('core:go:a%3Ab'));
    expect(log).toEqual(['mw:callback_query', 'go:a:b']);
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([{ callback_query_id: expect.any(String), text: 'ok' }]);
  });

  it('answers an unhandled tap, so the client spinner stops', async () => {
    const h = harness({ features: features([]) });
    await run(h, makeUpdate.callback('core:none'));
    expect(h.api.callsOf('answerCallbackQuery')).toHaveLength(1);
  });

  it('answers a tap of an expired ref with the expired text', async () => {
    const h = harness({ features: features([]) });
    await run(h, makeUpdate.callback('#gone'));
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([{ callback_query_id: expect.any(String), text: 'This button is no longer active.' }]);
  });

  it('gates a command by role: a user who may not run it gets the message handlers, as for an unknown command', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.command('stats'));
    expect(log).toEqual(['mw:message', 'echo:/stats']);
    log.length = 0;
    await run(h, makeUpdate.command('stats', '', { from: admin }));
    expect(log).toEqual(['mw:message', `stats:${ADMIN_ID}`]);
  });

  it('gates a tap by role with an alert', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.callback('admin:wipe'));
    expect(log).toEqual(['mw:callback_query']);
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([{ callback_query_id: expect.any(String), text: 'You cannot do this.', show_alert: true }]);
  });

  it('runs message handlers by priority across features, each gated', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.message('hi', { from: admin }));
    expect(log).toEqual(['mw:message', 'admin-sees-text', 'echo:hi']);
    log.length = 0;
    await run(h, makeUpdate.message('hi'));
    expect(log).toEqual(['mw:message', 'echo:hi']);
  });

  it('runs update handlers of any kind', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, {
      update_id: 1,
      my_chat_member: {
        chat: { id: 5, type: 'private' },
        from: TEST_USER,
        date: 1,
        old_chat_member: { status: 'member', user: TEST_USER },
        new_chat_member: { status: 'kicked', user: TEST_USER },
      },
    });
    expect(log).toContain('member:kicked');
  });

  it('gives /help and the menu from the same policy as the gate', async () => {
    const h = harness({ features: features([]), dict: { en: { 'help.start': '/start: begin', 'help.stats': '/stats: numbers', 'cmd.start': 'Start', 'cmd.admin': 'Admin' } } });
    await run(h, makeUpdate.command('help'));
    expect(h.api.callsOf('sendMessage').at(-1)?.text).toBe('/start: begin');
    await run(h, makeUpdate.command('help', '', { from: admin }));
    expect(h.api.callsOf('sendMessage').at(-1)?.text).toBe('/start: begin\n/stats: numbers');
    const list = new FeatureRegistry().add(...features([])).forBot('brand');
    const policy = new DefaultAccessPolicy();
    const user = { botId: 1, locale: 'en', roles: ['user'], permissions: new Set<string>() };
    expect(await menuFor(list, user, policy, (k) => k)).toEqual([{ command: 'start', description: 'cmd.start' }]);
    expect((await menuFor(list, { ...user, roles: ['user', 'admin'] }, policy, (k) => k)).map((c) => c.command)).toEqual(['start', 'stats']);
  });

  it('uses the language of the user, and a locale the user chose in the session', async () => {
    const h = harness({ features: features([]) });
    await run(h, makeUpdate.command('start', '', { from: { ...TEST_USER, language_code: 'ru' } }));
    expect(h.api.callsOf('sendMessage').at(-1)?.text).toBe('Старт');
    await h.sessions.set(`s:${BOT_A.id}:${TEST_USER.id}:${TEST_USER.id}:locale`, 'en', 60_000);
    await run(h, makeUpdate.command('start', '', { from: { ...TEST_USER, language_code: 'ru' } }));
    expect(h.api.callsOf('sendMessage').at(-1)?.text).toBe('Start');
  });

  it('ignores a command for another bot', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.command('start@other_bot'));
    expect(log).toEqual(['mw:message', 'echo:/start@other_bot']);
  });

  it('treats a suffixed command as foreign while the username is unknown', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log), bots: [{ name: BOT_A.name, id: BOT_A.id, transport: 'webhook', manager: false }] });
    h.api.fail('getMe', 'network');
    await run(h, makeUpdate.command('start@other_bot'));
    expect(log).toEqual(['mw:message', 'echo:/start@other_bot']);
    // getMe answers now: the username is cached, and a command for this bot runs.
    log.length = 0;
    await run(h, makeUpdate.command('start@bot111111_bot'));
    await run(h, makeUpdate.command('start@BOT111111_bot'));
    expect(log).toEqual(['mw:message', 'start:', 'mw:message', 'start:']);
    expect(h.api.callsOf('getMe')).toHaveLength(2);
  });

  it('refuses two features that claim one command, and a menu entry without its command', () => {
    const reg = new FeatureRegistry().add(defineFeature({ name: 'a', commands: { x: () => undefined } }), defineFeature({ name: 'b', commands: { x: () => undefined } }));
    expect(() => reg.forBot('brand')).toThrow(/both claim command \/x/);
    expect(() => defineFeature({ name: 'c', menu: [{ command: 'nope', description: 'd', priority: 1 }] })).toThrow(/names no command/);
    expect(() => defineFeature({ name: 'd', actions: { 'wz:x': () => undefined } })).toThrow(/wizard namespace/);
  });

  it('leaves out a fallback feature on each bot where another feature has its command', () => {
    const reg = new FeatureRegistry().addFallback(defineFeature({ name: 'built-in', commands: { x: () => undefined } }));
    expect(reg.forBot('brand').map((f) => f.name)).toEqual(['built-in']);
    reg.add(defineFeature({ name: 'product', bots: ['brand'], commands: { x: () => undefined } }));
    expect([reg.forBot('brand'), reg.forBot('manager')].map((list) => list.map((f) => f.name))).toEqual([['product'], ['built-in']]);
  });

  it('serves a feature that joins after the first update of a bot', async () => {
    const log: string[] = [];
    const h = harness({ features: features(log) });
    await run(h, makeUpdate.command('late'));
    h.features.add(defineFeature({ name: 'late', commands: { late: () => void log.push('late') } }));
    log.length = 0;
    await run(h, makeUpdate.command('late'));
    expect(log).toContain('late');
  });

  it('runs a feature only on the bots it names', async () => {
    const log: string[] = [];
    const only = defineFeature({ name: 'only', bots: ['manager'], commands: { ping: () => void log.push('ping') } });
    const h = harness({ features: [only] });
    await run(h, makeUpdate.command('ping'));
    expect(log).toEqual([]);
  });
});

describe('a handler that throws', () => {
  const broken = defineFeature({
    name: 'broken',
    actions: {
      'broken:tap': () => {
        throw new Error('the handler failed');
      },
    },
  });

  it('still answers the tap, and gives the handler error', async () => {
    const h = harness({ features: [broken] });
    await expect(run(h, makeUpdate.callback('broken:tap'))).rejects.toThrow('the handler failed');
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([{ callback_query_id: expect.any(String) }]);
  });

  it('gives the handler error when the answer fails too, and logs the answer', async () => {
    const log = recordingLogger();
    const h = harness({ features: [broken], log });
    h.api.fail('answerCallbackQuery', { error_code: 400, description: 'Bad Request: query is too old' });
    await expect(run(h, makeUpdate.callback('broken:tap'))).rejects.toThrow('the handler failed');
    expect(log.lines.map((l) => l.message)).toContain('telegram.callback.answer_failed');
  });
});

describe('subscription updates', () => {
  it('gives a subscription update to its handler with the subscriber as the actor, and asks Telegram for the kind', async () => {
    const seen: unknown[] = [];
    const billing = defineFeature({ name: 'billing', updates: { subscription: (ctx) => void seen.push([ctx.kind, ctx.userId, ctx.actor.userId, ctx.update.subscription?.state]) } });
    const h = harness({ features: [billing] });
    await run(h, { update_id: 1, subscription: { user: TEST_USER, invoice_payload: 'plan-1', state: 'canceled' } });
    expect(seen).toEqual([['subscription', TEST_USER.id, TEST_USER.id, 'canceled']]);
    expect(h.runtime.allowedUpdates((await h.registry.get(BOT_A.id))!)).toContain('subscription');
  });
});

describe('access refusals', () => {
  const refusal = (entry: string, name: string) => ({
    level: 'info',
    message: 'telegram.access.refused',
    fields: { botId: BOT_A.id, userId: TEST_USER.id, chatId: TEST_USER.id, entry, name },
  });

  it('logs a refused command and still treats it as an unknown one', async () => {
    const log = recordingLogger();
    const seen: string[] = [];
    const h = harness({ features: features(seen), log });
    await run(h, makeUpdate.command('stats'));
    expect(log.lines).toContainEqual(refusal('command', 'stats'));
    expect(seen).toEqual(['mw:message', 'echo:/stats']);
  });

  it('logs a refused tap and keeps the alert by default', async () => {
    const log = recordingLogger();
    const h = harness({ features: features([]), log });
    await run(h, makeUpdate.callback('admin:wipe'));
    expect(log.lines).toContainEqual(refusal('action', 'admin:wipe'));
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([expect.objectContaining({ text: 'You cannot do this.', show_alert: true })]);
  });

  it('answers a refused tap with no text when refusals are silent', async () => {
    const log = recordingLogger();
    const h = harness({ features: features([]), log, refusals: 'silent' });
    await run(h, makeUpdate.callback('admin:wipe'));
    expect(log.lines).toContainEqual(refusal('action', 'admin:wipe'));
    expect(h.api.callsOf('answerCallbackQuery')).toEqual([{ callback_query_id: expect.any(String) }]);
  });
});

describe('messages without text', () => {
  it('reach only a handler that asks for them', async () => {
    const seen: string[] = [];
    const media = defineFeature({
      name: 'media',
      messages: [
        { priority: 1, run: () => void seen.push('text only') },
        { priority: 2, withoutText: true, run: (ctx) => void seen.push(`photo:${String(Array.isArray(ctx.message?.photo))}`) },
      ],
    });
    const h = harness({ features: [media] });
    await run(h, { update_id: 1, message: PHOTO });
    expect(seen).toEqual(['photo:true']);
  });

  it('obey the access rule of the handler', async () => {
    const seen: string[] = [];
    const media = defineFeature({ name: 'media', messages: [{ priority: 1, withoutText: true, access: 'admin', run: () => void seen.push('photo') }] });
    const h = harness({ features: [media] });
    await run(h, { update_id: 1, message: PHOTO });
    expect(seen).toEqual([]);
  });
});

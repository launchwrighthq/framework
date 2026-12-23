// The router of one bot: middlewares of every feature, then the update handlers, then commands,
// button taps, a running wizard, and message handlers by priority. Every entry passes the access
// policy first.
import { isDeepStrictEqual } from 'node:util';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { errorLine } from '../../services/log-scrub.mts';
import type { AccessPolicy } from './access.mts';
import type { CallbackArg, CallbackCodec } from './callback.mts';
import type { SendExtra, TgContext, WizardControl } from './context.mts';
import { actionOf, allowed, commandOf, type FeatureDef, type Middleware } from './feature.mts';
import type { ButtonSpec } from './keyboard.mts';
import { OFFER_ROUTE, offerKey, type OfferEntry } from './offer.mts';
import {
  stepWizard,
  verifyWizardSignature,
  WIZARD_BACK,
  WIZARD_CANCEL,
  WIZARD_KEY_LABEL,
  type WizardDef,
  type WizardEvent,
  type WizardSession,
  type WizardView,
  wizardSignature,
} from './wizard.mts';

const COMMAND = /^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]{1,64}))?(?:\s+([\s\S]*))?$/;
const WIZARD_SESSION = 'wizard';
export const DEFAULT_WIZARD_TTL_MS = 30 * 60_000;

/** Reads `/name@bot args`. Returns null for text that is not a command. */
export function parseCommand(text: string | undefined): { name: string; bot?: string; args: string } | null {
  if (!text) return null;
  const m = COMMAND.exec(text.trim());
  if (!m) return null;
  return { name: (m[1] as string).toLowerCase(), ...(m[2] ? { bot: m[2] } : {}), args: (m[3] ?? '').trim() };
}

async function compose(middlewares: readonly Middleware[], ctx: TgContext, last: () => Promise<void>): Promise<void> {
  let index = -1;
  const run = async (i: number): Promise<void> => {
    if (i <= index) throw new LaunchwrightError('telegram.middleware.next', 'A middleware called next() twice.');
    index = i;
    const mw = middlewares[i];
    if (!mw) return last();
    await mw(ctx, () => run(i + 1));
  };
  await run(0);
}

export interface RouterDeps {
  policy: AccessPolicy;
  codec: CallbackCodec;
}

export class BotRouter implements WizardControl {
  private readonly wizards = new Map<string, { def: WizardDef; feature: FeatureDef }>();

  constructor(
    readonly features: readonly FeatureDef[],
    private readonly deps: RouterDeps,
  ) {
    for (const feature of features) for (const def of feature.wizards ?? []) this.wizards.set(def.id, { def, feature });
  }

  /** The i18n namespaces that the features of this bot need. */
  namespaces(): string[] {
    return [...new Set(['telegram', ...this.features.flatMap((f) => f.namespaces ?? [])])];
  }

  async handle(ctx: TgContext): Promise<void> {
    const middlewares = this.features.flatMap((f) => f.middlewares ?? []);
    try {
      await compose(middlewares, ctx, () => this.dispatch(ctx));
    } catch (error) {
      // The answer stops the spinner of the button. Its own failure must not hide the handler error.
      await ctx.answer().catch((failed: unknown) => ctx.log?.warn('telegram.callback.answer_failed', { botId: ctx.bot.id, error: errorLine(failed) }));
      throw error;
    }
    await ctx.answer();
  }

  private async dispatch(ctx: TgContext): Promise<void> {
    for (const f of this.features) {
      const handler = ctx.kind === 'unknown' ? undefined : f.updates?.[ctx.kind];
      if (handler && (await allowed(this.deps.policy, ctx.actor, f))) await handler(ctx);
    }
    if (ctx.kind === 'callback_query') return this.onCallback(ctx);
    if (ctx.kind === 'message') return ctx.text === undefined ? this.runMessages(ctx) : this.onText(ctx);
  }

  private async onCallback(ctx: TgContext): Promise<void> {
    const data = ctx.callbackQuery?.data;
    if (data === undefined) return;
    const payload = await this.deps.codec.decode(ctx.bot.id, data);
    if (!payload) {
      await ctx.answer(ctx.t('telegram.expired'));
      return;
    }
    ctx.callback = payload;
    if (payload.route.startsWith('wz:')) return this.onWizardAction(ctx, payload.route.slice(3), payload.args);
    if (payload.route === OFFER_ROUTE) return this.onOffer(ctx, payload.args[0]);
    for (const f of this.features) {
      const def = f.actions?.[payload.route];
      if (!def) continue;
      const action = actionOf(def);
      if (!(await allowed(this.deps.policy, ctx.actor, f, action.access))) return ctx.refuse({ entry: 'action', name: payload.route });
      await action.run(ctx);
      return;
    }
    ctx.log?.debug('telegram.callback.unrouted', { botId: ctx.bot.id, route: payload.route });
  }

  /**
   * A tap on an offer button. The data lives in the state store under `offer:<id>`, not in the
   * button. The tap reads the offer and spends one use, then runs the feature action it names with
   * the data in `ctx.offerData`. A gone, expired or spent offer answers the expired notice and runs
   * no handler.
   */
  private async onOffer(ctx: TgContext, id: string | undefined): Promise<void> {
    const key = id === undefined ? undefined : offerKey(id);
    const entry = key === undefined ? undefined : await ctx.offers.get<OfferEntry>(key);
    const spent = key === undefined ? false : await ctx.offers.consume(key);
    if (!entry || !spent) {
      await ctx.answer(ctx.t('telegram.offer.expired'));
      return;
    }
    for (const f of this.features) {
      const def = f.actions?.[entry.action];
      if (!def) continue;
      const action = actionOf(def);
      if (!(await allowed(this.deps.policy, ctx.actor, f, action.access))) return ctx.refuse({ entry: 'action', name: entry.action });
      ctx.offerData = entry.data;
      await action.run(ctx);
      return;
    }
    ctx.log?.debug('telegram.offer.unrouted', { botId: ctx.bot.id, action: entry.action });
  }

  private async onText(ctx: TgContext): Promise<void> {
    const command = parseCommand(ctx.text);
    // A command with `@bot` is for this bot only when the username is known and equal. With the
    // username unknown, a suffixed command counts as foreign, so it cannot reach the wrong bot.
    const forOtherBot = command?.bot !== undefined && (ctx.bot.username === undefined || command.bot.toLowerCase() !== ctx.bot.username.toLowerCase());
    if (command && !forOtherBot) {
      for (const f of this.features) {
        const def = f.commands?.[command.name];
        if (!def) continue;
        const cmd = commandOf(def);
        // A command that the actor may not run behaves as an unknown command: it goes on to the
        // message handlers, and its existence is not shown.
        if (!(await allowed(this.deps.policy, ctx.actor, f, cmd.access))) {
          ctx.logRefusal({ entry: 'command', name: command.name });
          break;
        }
        ctx.command = { name: command.name, args: command.args };
        await this.dropWizard(ctx);
        await cmd.run(ctx);
        return;
      }
    }
    if (!command && (await this.onWizardText(ctx))) return;
    await this.runMessages(ctx);
  }

  /** The message handlers by priority. A message without text reaches only those with `withoutText`. */
  private async runMessages(ctx: TgContext): Promise<void> {
    const handlers = this.features
      .flatMap((f, order) => (f.messages ?? []).filter((m) => ctx.text !== undefined || m.withoutText === true).map((m) => ({ f, m, order })))
      .sort((a, b) => a.m.priority - b.m.priority || a.order - b.order);
    const chain: Middleware[] = [];
    for (const { f, m } of handlers) {
      if (await allowed(this.deps.policy, ctx.actor, f, m.access)) chain.push(m.run);
    }
    await compose(chain, ctx, async () => undefined);
  }

  // Wizards.

  async start(ctx: TgContext, id: string, input?: unknown): Promise<void> {
    const entry = this.wizards.get(id);
    if (!entry) throw new LaunchwrightError('telegram.wizard.unknown', `No feature of bot "${ctx.bot.name}" has wizard "${id}".`, { context: { id } });
    if (!(await this.wizardAllowed(ctx, entry))) return ctx.refuse({ entry: 'wizard', name: id });
    const session: WizardSession = { id, state: entry.def.start(input, ctx.actor), history: [] };
    const [text, extra, actions] = await this.view(ctx, entry.def, session);
    const sent = await ctx.reply(text, extra);
    await this.save(ctx, entry.def, { ...session, actions, messageId: sent.message_id });
  }

  /** The rule of the feature that declares the wizard, and the rule of the wizard. */
  private wizardAllowed(ctx: TgContext, entry: { def: WizardDef; feature: FeatureDef }): Promise<boolean> {
    return allowed(this.deps.policy, ctx.actor, entry.feature, entry.def.access);
  }

  /**
   * A tap on a wizard button. It runs only when the actor may use the wizard, the signature is
   * valid, the tap is on the message that shows the wizard now, and that message offers the action.
   * Any other tap is stale.
   */
  private async onWizardAction(ctx: TgContext, id: string, args: string[]): Promise<void> {
    const entry = this.wizards.get(id);
    const handle = ctx.session(WIZARD_SESSION);
    const session = await handle.get<WizardSession>();
    if (!entry || !session || session.id !== id) {
      await ctx.answer(ctx.t('telegram.expired'));
      return;
    }
    if (!(await this.wizardAllowed(ctx, entry))) {
      await handle.clear();
      await ctx.refuse({ entry: 'wizard', name: id });
      return;
    }
    const [signature = '', action = '', ...rest] = args;
    const messageId = ctx.callbackQuery?.message?.message_id;
    const valid =
      verifyWizardSignature(this.key(ctx), ctx.chatId, id, action, rest, signature) &&
      messageId !== undefined &&
      messageId === session.messageId &&
      (session.actions ?? []).includes(action);
    if (!valid) {
      ctx.log?.debug('telegram.wizard.stale', { botId: ctx.bot.id, wizard: id, action });
      await ctx.answer(ctx.t('telegram.expired'));
      return;
    }
    if (!(await this.apply(ctx, entry.def, session, { type: 'action', action, args: rest }, 'edit'))) await ctx.answer(ctx.t('telegram.expired'));
  }

  /**
   * A text for the running wizard. When another update moved the wizard during the lookup of this
   * text, the text runs again on the wizard as it is now. False when no wizard takes the text.
   */
  private async onWizardText(ctx: TgContext): Promise<boolean> {
    if (this.wizards.size === 0) return false;
    let out = await this.wizardText(ctx);
    while (out === 'stale') out = await this.wizardText(ctx);
    return out === 'done';
  }

  private async wizardText(ctx: TgContext): Promise<'done' | 'stale' | 'none'> {
    const handle = ctx.session(WIZARD_SESSION);
    const session = await handle.get<WizardSession>();
    if (!session) return 'none';
    const entry = this.wizards.get(session.id);
    if (!entry) return 'none';
    if (!(await this.wizardAllowed(ctx, entry))) {
      await handle.clear();
      await ctx.refuse({ entry: 'wizard', name: session.id });
      return 'done';
    }
    return (await this.apply(ctx, entry.def, session, { type: 'text', text: ctx.text ?? '' }, 'send')) ? 'done' : 'stale';
  }

  /** The key that signs wizard buttons, derived from the bot token. */
  private key(ctx: TgContext): Buffer {
    return ctx.api.deriveKey(WIZARD_KEY_LABEL);
  }

  /** Steps the wizard with one event. False when the stored wizard changed during the lookup: nothing was done. */
  private async apply(ctx: TgContext, def: WizardDef, session: WizardSession, event: WizardEvent, mode: 'edit' | 'send'): Promise<boolean> {
    const ready = await this.resolve(ctx, def, session, event);
    if (!ready) return false;
    const out = stepWizard(def, session, ready);
    if (out.kind === 'cancel') {
      await ctx.session(WIZARD_SESSION).clear();
      await this.show(ctx, mode, ctx.t('telegram.wizard.canceled'), {}, session.messageId);
      return true;
    }
    if (out.kind === 'done') {
      await ctx.session(WIZARD_SESSION).clear();
      const text = await def.finish?.(out.state, ctx.actor, ctx);
      const [finalText, extra] = typeof text === 'string' ? [text, {}] : await this.view(ctx, def, { ...session, state: out.state }, false);
      await this.show(ctx, mode, finalText, extra, session.messageId);
      await def.after?.(out.state, ctx);
      return true;
    }
    const [text, extra, actions] = await this.view(ctx, def, out.session);
    const messageId = await this.show(ctx, mode, text, extra, session.messageId);
    await this.save(ctx, def, { ...out.session, actions, ...(messageId !== undefined ? { messageId } : {}) });
    return true;
  }

  /**
   * The event with the answer of the wizard's `resolve`. Undefined when the stored wizard changed
   * during the lookup, for example by a command on another replica: a step from the old state would
   * bring that wizard back.
   */
  private async resolve(ctx: TgContext, def: WizardDef, session: WizardSession, event: WizardEvent): Promise<WizardEvent | undefined> {
    const builtIn = event.type === 'action' && (event.action === WIZARD_BACK || event.action === WIZARD_CANCEL);
    if (!def.resolve || builtIn) return event;
    const resolved = await def.resolve(session.state, event, ctx);
    if (isDeepStrictEqual(await ctx.session(WIZARD_SESSION).get<WizardSession>(), session)) return { ...event, resolved };
    ctx.log?.debug('telegram.wizard.stale', { botId: ctx.bot.id, wizard: def.id, event: event.type });
    return undefined;
  }

  /** Edits the wizard message after a tap, or sends a new one after text. Returns the message id. */
  private async show(ctx: TgContext, mode: 'edit' | 'send', text: string, extra: SendExtra, messageId: number | undefined): Promise<number | undefined> {
    if (mode === 'edit' && ctx.callbackQuery?.message) {
      await ctx.edit(text, extra);
      return ctx.callbackQuery.message.message_id;
    }
    if (mode === 'send' && messageId !== undefined && ctx.chatId !== undefined) {
      // Take the buttons off the old message, so a tap on it cannot step the wizard twice.
      await ctx.api.editMessageReplyMarkup(ctx.chatId, messageId, undefined).then(
        () => undefined,
        (error: unknown) => ctx.log?.debug('telegram.wizard.unmark', { error: String(error) }),
      );
    }
    const sent = await ctx.reply(text, extra);
    return sent.message_id;
  }

  /**
   * The text and buttons of a wizard state, and the actions that the buttons offer. Each button
   * carries `wz:<id>:<signature>:<action>:<args>`; the codec stores it by ref when it is over 64
   * bytes.
   */
  private async view(ctx: TgContext, def: WizardDef, session: WizardSession, controls = true): Promise<[string, SendExtra, string[]]> {
    const view: WizardView = def.render(session.state, (key, values) => ctx.t(key, values));
    const route = `wz:${def.id}`;
    const key = this.key(ctx);
    const actions = new Set<string>();
    const signed = (text: string, action: string, args: readonly CallbackArg[] = []): ButtonSpec => {
      actions.add(action);
      return { text, action: route, args: [wizardSignature(key, ctx.chatId, def.id, action, args), action, ...args] };
    };
    const keyboard: ButtonSpec[][] = (view.buttons ?? []).map((row) => row.map((b): ButtonSpec => ({ ...('url' in b ? { text: b.text, url: b.url } : signed(b.text, b.action, b.args)), ...(b.style ? { style: b.style } : {}) })));
    if (controls) {
      const nav: ButtonSpec[] = [];
      if (view.back && session.history.length > 0) nav.push(signed(ctx.t('telegram.wizard.back'), WIZARD_BACK));
      if (view.cancel !== false) nav.push(signed(ctx.t('telegram.wizard.cancel'), WIZARD_CANCEL));
      if (nav.length > 0) keyboard.push(nav);
    }
    return [view.text, { ...(keyboard.length > 0 ? { keyboard } : {}), ...(view.parseMode ? { parse_mode: view.parseMode } : {}) }, [...actions]];
  }

  private save(ctx: TgContext, def: WizardDef, session: WizardSession): Promise<void> {
    return ctx.session(WIZARD_SESSION).set(session, def.ttlMs ?? ctx.times.wizardTtlMs ?? DEFAULT_WIZARD_TTL_MS);
  }

  /** A command ends a running wizard of the chat. */
  private async dropWizard(ctx: TgContext): Promise<void> {
    if (this.wizards.size > 0) await ctx.session(WIZARD_SESSION).clear();
  }
}


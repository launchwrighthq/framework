// The wizard: a pure `reduce` over events and a pure `render` of a state. The engine stores the
// state in the session, routes button taps (`wz:<id>`) and text to `reduce`, and shows `render`.
// `back` and `cancel` are built in: back returns to the state before the last step.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AccessRule, TgActor } from './access.mts';
import { type CallbackArg, packCallback, signCallback, verifyCallback } from './callback.mts';
import type { TgContext } from './context.mts';
import type { ButtonStyle, ParseMode } from './types.mts';

/** `resolved` is the answer of `WizardDef.resolve`, when the wizard has one. */
export type WizardEvent = ({ type: 'text'; text: string } | { type: 'action'; action: string; args: string[] }) & { resolved?: unknown };

/** The result of one `reduce`: a next state, a finished state, or a cancel. */
export type WizardStep<S> = { state: S } | { done: S } | { cancel: true };

export type WizardButton = { style?: ButtonStyle } & ({ text: string; action: string; args?: readonly CallbackArg[] } | { text: string; url: string });

export interface WizardView {
  text: string;
  /** The parse mode of `text`. `render` escapes the values in it. Default: plain text. */
  parseMode?: ParseMode;
  buttons?: WizardButton[][];
  /** Adds a row with the built-in back button. Default false. */
  back?: boolean;
  /** Adds the built-in cancel button. Default true. */
  cancel?: boolean;
}

export type Translate = (key: string, values?: Record<string, unknown>) => string;

export interface WizardDef<S = any> {
  /** Lower case, a letter first, at most 32 characters. Buttons use the route `wz:<id>`. */
  id: string;
  /** How long an idle wizard lives. Default 30 minutes. */
  ttlMs?: number;
  /** A rule for every step, on top of the rule of the feature that declares the wizard. */
  access?: AccessRule;
  start(input: unknown, actor: TgActor): S;
  /**
   * Looks up what `reduce` needs for a tap or a text, before `reduce` runs. The answer is
   * `event.resolved`. It does not run for back and cancel. When the wizard moved on during the
   * lookup, the engine drops the event.
   */
  resolve?(state: S, event: WizardEvent, ctx: TgContext): Promise<unknown> | unknown;
  reduce(state: S, event: WizardEvent): WizardStep<S>;
  render(state: S, t: Translate): WizardView;
  /** Runs once with the finished state. The engine shows its text as plain text, when it returns one. */
  finish?(state: S, actor: TgActor, ctx?: TgContext): Promise<string | void> | string | void;
  /** Runs after the engine showed the last message of a finished wizard, for an answer of its own. */
  after?(state: S, ctx: TgContext): Promise<void> | void;
}

const ID = /^[a-z][a-z0-9_]{0,31}$/;
/** The actions that the engine handles itself. */
export const WIZARD_BACK = 'back';
export const WIZARD_CANCEL = 'cancel';

/** The label of the key that signs wizard buttons. `BotApi.deriveKey` derives it from the token. */
export const WIZARD_KEY_LABEL = 'launchwright.telegram.wizard';

function signedData(chatId: number | undefined, id: string, action: string, args: readonly CallbackArg[]): string {
  return `${chatId ?? '-'}\n${packCallback(`wz:${id}`, [action, ...args])}`;
}

/** The signature of a wizard button in one chat: the first argument after `wz:<id>`. */
export function wizardSignature(key: Uint8Array, chatId: number | undefined, id: string, action: string, args: readonly CallbackArg[] = []): string {
  return signCallback(key, signedData(chatId, id, action, args));
}

/** True when `signature` signs this action and its arguments in this chat. */
export function verifyWizardSignature(key: Uint8Array, chatId: number | undefined, id: string, action: string, args: readonly string[], signature: string): boolean {
  return verifyCallback(key, signedData(chatId, id, action, args), signature);
}

export function defineWizard<S>(def: WizardDef<S>): WizardDef<S> {
  if (!ID.test(def.id)) {
    throw new LaunchwrightError('telegram.wizard.id', `Wizard id "${def.id}" must be lower case, a letter first, at most 32 characters.`, { context: { id: def.id } });
  }
  return def;
}

/** The stored state of a running wizard. */
export interface WizardSession<S = unknown> {
  id: string;
  state: S;
  /** The states before each step, for `back`. */
  history: S[];
  /** The message that shows the wizard. */
  messageId?: number;
  /** The actions that the buttons of that message offer. A tap with another action is stale. */
  actions?: string[];
}

export type WizardOutcome<S> = { kind: 'state'; session: WizardSession<S> } | { kind: 'done'; state: S } | { kind: 'cancel' };

/** Applies one event to a stored wizard. Pure. */
export function stepWizard<S>(def: WizardDef<S>, session: WizardSession<S>, event: WizardEvent): WizardOutcome<S> {
  if (event.type === 'action' && event.action === WIZARD_CANCEL) return { kind: 'cancel' };
  if (event.type === 'action' && event.action === WIZARD_BACK) {
    const history = [...session.history];
    const previous = history.pop();
    return { kind: 'state', session: { ...session, state: previous ?? session.state, history } };
  }
  const step = def.reduce(session.state, event);
  if ('cancel' in step) return { kind: 'cancel' };
  if ('done' in step) return { kind: 'done', state: step.done };
  if (Object.is(step.state, session.state)) return { kind: 'state', session };
  return { kind: 'state', session: { ...session, state: step.state, history: [...session.history, session.state] } };
}

/**
 * Runs a wizard over a list of events with no I/O, for tests: the views after each step, and the
 * end (a done state or a cancel) when one came.
 */
export function runWizard<S>(
  def: WizardDef<S>,
  input: unknown,
  events: WizardEvent[],
  opts: { actor?: TgActor; t?: Translate } = {},
): { views: WizardView[]; state: S; done?: S; canceled?: boolean } {
  const actor: TgActor = opts.actor ?? { botId: 0, locale: 'en', roles: ['user'], permissions: new Set() };
  const t: Translate = opts.t ?? ((key) => key);
  let session: WizardSession<S> = { id: def.id, state: def.start(input, actor), history: [] };
  const views = [def.render(session.state, t)];
  for (const event of events) {
    const out = stepWizard(def, session, event);
    if (out.kind === 'cancel') return { views, state: session.state, canceled: true };
    if (out.kind === 'done') return { views, state: out.state, done: out.state };
    session = out.session;
    views.push(def.render(session.state, t));
  }
  return { views, state: session.state };
}

// Feature manifests: a feature declares its Telegram surface as data (commands, actions, message
// handlers, update handlers, middlewares, help, menu, wizards). The router, the menu sync and
// /help all read the same manifests through the same access policy.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AccessPolicy, AccessRule, TgActor } from './access.mts';
import { checkRoute } from './callback.mts';
import type { TgContext } from './context.mts';
import type { BotCommand, UpdateKind } from './types.mts';
import type { WizardDef } from './wizard.mts';

export type Handler = (ctx: TgContext) => Promise<void> | void;
/** Calls `next()` to pass the update on. */
export type Middleware = (ctx: TgContext, next: () => Promise<void>) => Promise<void> | void;

export interface CommandDef {
  run: Handler;
  access?: AccessRule;
}

export interface ActionDef {
  /** `ctx.callback.args` holds the arguments of the button. */
  run: Handler;
  access?: AccessRule;
}

/** A handler of message text or a caption (no command, or a command that no feature knows). */
export interface MessageDef {
  /** The global order across all features, ascending. */
  priority: number;
  /** Calls `next()` when the message is not for it. */
  run: Middleware;
  access?: AccessRule;
  /**
   * Also takes a message with no text and no caption, such as a photo, a contact or a service
   * message. A running wizard does not take such a message. Default false.
   */
  withoutText?: boolean;
}

/** One line of /help. `key` is an i18n key. */
export interface HelpEntry {
  key: string;
  values?: Record<string, unknown>;
  priority: number;
  access?: AccessRule;
}

/** One entry of the "/" command menu. `description` is an i18n key. */
export interface MenuEntry {
  command: string;
  description: string;
  priority: number;
  access?: AccessRule;
}

export interface FeatureDef {
  /** Lower case, a letter first. Unique in a project. */
  name: string;
  /**
   * The bots that run this feature, by `featureKey`: a config bot name (`brand`), `db:<id>`,
   * `managed:<id>`, or `db:*` and `managed:*` for every bot of the kind. Default: every bot.
   */
  bots?: readonly string[];
  /** A rule for every command, action and message handler of the feature. */
  access?: AccessRule;
  /** i18n namespaces to load before a handler runs. Default `['telegram']`. */
  namespaces?: readonly string[];
  /** `/name` to its handler. A name is 1 to 32 of a-z, 0-9 and _. */
  commands?: Record<string, Handler | CommandDef>;
  /** Callback route `<ns>:<action>` to its handler. */
  actions?: Record<string, Handler | ActionDef>;
  messages?: readonly MessageDef[];
  /** A handler per update kind, for example `pre_checkout_query` or `my_chat_member`. */
  updates?: Partial<Record<UpdateKind, Handler>>;
  middlewares?: readonly Middleware[];
  help?: readonly HelpEntry[];
  menu?: readonly MenuEntry[];
  wizards?: readonly WizardDef[];
}

const NAME = /^[a-z][a-z0-9_-]{0,63}$/;
const COMMAND = /^[a-z0-9_]{1,32}$/;

function fail(feature: string, message: string, extra: Record<string, unknown> = {}): never {
  throw new LaunchwrightError('telegram.feature.invalid', `Feature "${feature}": ${message}`, { context: { feature, ...extra } });
}

/**
 * Checks a feature manifest and returns it. A menu entry must name a command of the same feature,
 * so the menu and the router cannot drift apart.
 */
export function defineFeature(def: FeatureDef): FeatureDef {
  if (!NAME.test(def.name)) fail(def.name, 'the name must be lower case, a letter first');
  for (const name of Object.keys(def.commands ?? {})) if (!COMMAND.test(name)) fail(def.name, `command "${name}" must be 1 to 32 of a-z, 0-9 and _`, { command: name });
  for (const route of Object.keys(def.actions ?? {})) {
    if (route.startsWith('wz:')) fail(def.name, `action route "${route}" uses the wizard namespace wz`, { route });
    checkRoute(route);
  }
  for (const entry of def.menu ?? []) {
    if (!def.commands || !Object.hasOwn(def.commands, entry.command)) fail(def.name, `menu entry "${entry.command}" names no command of this feature`, { command: entry.command });
  }
  return def;
}

export function commandOf(def: Handler | CommandDef): CommandDef {
  return typeof def === 'function' ? { run: def } : def;
}

export function actionOf(def: Handler | ActionDef): ActionDef {
  return typeof def === 'function' ? { run: def } : def;
}

/** The features of a project. Features add in order; the order of middlewares follows it. */
export class FeatureRegistry {
  private readonly features: FeatureDef[] = [];
  private readonly fallbacks = new Set<FeatureDef>();
  private readonly listeners: Array<() => void> = [];

  add(...features: FeatureDef[]): this {
    for (const f of features) {
      defineFeature(f);
      if (this.features.some((x) => x.name === f.name)) {
        throw new LaunchwrightError('telegram.feature.duplicate', `Two features use the name "${f.name}".`, { context: { feature: f.name } });
      }
      this.features.push(f);
    }
    for (const listener of this.listeners) listener();
    return this;
  }

  /** Adds a feature that serves a bot only while no other feature of that bot has one of its commands. */
  addFallback(feature: FeatureDef): this {
    this.fallbacks.add(feature);
    return this.add(feature);
  }

  /** Calls `listener` after each later `add`. */
  onAdd(listener: () => void): void {
    this.listeners.push(listener);
  }

  /**
   * The features of one bot, by its `featureKey`. Throws when two of them claim one command, action or
   * wizard.
   */
  forBot(botName: string): FeatureDef[] {
    const colon = botName.indexOf(':');
    const wildcard = colon > 0 ? `${botName.slice(0, colon)}:*` : undefined;
    const joined = this.features.filter((f) => !f.bots || f.bots.includes(botName) || (wildcard !== undefined && f.bots.includes(wildcard)));
    const taken = new Set(joined.filter((f) => !this.fallbacks.has(f)).flatMap((f) => Object.keys(f.commands ?? {})));
    const list = joined.filter((f) => !this.fallbacks.has(f) || !Object.keys(f.commands ?? {}).some((c) => taken.has(c)));
    const owners = new Map<string, string>();
    const claim = (what: string, feature: string): void => {
      const owner = owners.get(what);
      if (owner !== undefined) {
        throw new LaunchwrightError('telegram.feature.conflict', `Features "${owner}" and "${feature}" both claim ${what} on bot "${botName}".`, {
          context: { bot: botName, what },
        });
      }
      owners.set(what, feature);
    };
    for (const f of list) {
      for (const c of Object.keys(f.commands ?? {})) claim(`command /${c}`, f.name);
      for (const a of Object.keys(f.actions ?? {})) claim(`action ${a}`, f.name);
      for (const w of f.wizards ?? []) claim(`wizard ${w.id}`, f.name);
    }
    return list;
  }

  all(): FeatureDef[] {
    return [...this.features];
  }
}

/** True when the actor passes the feature rule and the entry rule. */
export async function allowed(policy: AccessPolicy, actor: TgActor, feature: FeatureDef, rule?: AccessRule): Promise<boolean> {
  return (await policy.allows(actor, feature.access)) && (await policy.allows(actor, rule));
}

/** The "/" menu that one actor sees, in priority order, with descriptions in the actor's locale. */
export async function menuFor(
  features: readonly FeatureDef[],
  actor: TgActor,
  policy: AccessPolicy,
  t: (key: string) => string,
): Promise<BotCommand[]> {
  const entries = features.flatMap((f) => (f.menu ?? []).map((entry) => ({ f, entry })));
  entries.sort((a, b) => a.entry.priority - b.entry.priority);
  const out: BotCommand[] = [];
  for (const { f, entry } of entries) {
    const command = commandOf(f.commands?.[entry.command] as Handler | CommandDef);
    if (!(await allowed(policy, actor, f, command.access))) continue;
    if (!(await policy.allows(actor, entry.access))) continue;
    out.push({ command: entry.command, description: t(entry.description).slice(0, 256) });
  }
  return out;
}

/** The /help lines that one actor sees, in priority order. */
export async function helpFor(
  features: readonly FeatureDef[],
  actor: TgActor,
  policy: AccessPolicy,
  t: (key: string, values?: Record<string, unknown>) => string,
): Promise<string[]> {
  const entries = features.flatMap((f) => (f.help ?? []).map((entry) => ({ f, entry })));
  entries.sort((a, b) => a.entry.priority - b.entry.priority);
  const out: string[] = [];
  for (const { f, entry } of entries) {
    if (await allowed(policy, actor, f, entry.access)) out.push(t(entry.key, entry.values));
  }
  return out;
}

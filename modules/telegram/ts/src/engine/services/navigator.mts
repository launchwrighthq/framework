// The navigator runtime. It keeps a back stack per user in the session, renders one screen in one
// message, and adds Back and Home. `defineRouter` turns a route table into a feature: the `nav:`
// actions, the entry commands, the default /start and /help, and the deep-link entry.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AccessRule } from './access.mts';
import type { TgContext } from './context.mts';
import { TelegramApiError } from './errors.mts';
import { defineFeature, type FeatureDef, type Handler, type HelpEntry, type MenuEntry, type MessageDef } from './feature.mts';
import type { ButtonSpec } from './keyboard.mts';
import { parseCommand } from './router.mts';
import { findRoute, isRedirect, matchRoute, NAV_BACK, NAV_GO, NAV_HOME, type Nav, route, type RouteDef, type ScreenArgs, type ScreenView } from './screen.mts';

const NAV_SESSION = 'nav';
const MAX_REDIRECTS = 8;
/** The priority of the router's prompt message handler. A product handler before it uses a lower number. */
const PROMPT_PRIORITY = 100;
/** The base priority of a router's auto menu entries. An explicit `menu` entry keeps its own. */
const ROUTER_MENU_PRIORITY = 100;

/** The stored navigation state of one user: the path stack and the message that shows the screen. */
export interface NavState {
  /** Paths, the current screen last. */
  stack: string[];
  /** The message the navigator edits in place. */
  messageId?: number;
}

export interface RouterDef {
  /** Lower case, a letter first. Unique in a project. */
  name: string;
  /** The path of the home route. `/start` and Home render it. */
  home: string;
  routes: readonly RouteDef[];
  /** A command name to a route path, for example `{ mybots: 'bots' }`. `/start` defaults to home. */
  commands?: Record<string, string>;
  /** A rule for every screen, on top of each route's own rule. */
  access?: AccessRule;
  namespaces?: readonly string[];
  menu?: readonly MenuEntry[];
  /** The /help lines. Without it, /help lists the visible commands. */
  help?: readonly HelpEntry[];
  /** Maps a `/start` deep-link payload to a path. Default: `_` becomes `/`, an unknown path goes home. */
  deepLink?: (payload: string) => string;
}

const NAME = /^[a-z][a-z0-9_]{0,31}$/;

function defaultDeepLink(payload: string): string {
  return payload.replace(/_/g, '/');
}

/** Builds the keyboard of a screen: the view rows, then the Back and Home row the stack allows. */
function keyboardOf(ctx: TgContext, view: ScreenView, stack: string[], home: string): ButtonSpec[][] {
  const rows: ButtonSpec[][] = (view.rows ?? []).map((row) => [...row]);
  const nav: ButtonSpec[] = [];
  if (view.back !== false && stack.length > 1) nav.push({ text: ctx.t('telegram.nav.back'), action: NAV_BACK });
  if (view.home !== false && stack[stack.length - 1] !== home) nav.push({ text: ctx.t('telegram.nav.home'), action: NAV_HOME });
  if (nav.length > 0) rows.push(nav);
  return rows;
}

/** The navigator of one update. It reads and writes the `nav` session of the user. */
export class Navigator {
  readonly nav: Nav;

  constructor(
    private readonly ctx: TgContext,
    private readonly def: RouterDef,
  ) {
    this.nav = {
      go: (path) => this.push(path),
      replace: (path) => this.swap(path),
      back: () => this.pop(),
      home: () => this.reset(this.def.home),
    };
  }

  private state(): Promise<NavState | undefined> {
    return this.ctx.session(NAV_SESSION).get<NavState>();
  }

  private save(state: NavState): Promise<void> {
    return this.ctx.session(NAV_SESSION).set(state);
  }

  /** A command entry: resets the stack to one path and sends a new message. */
  enter(path: string): Promise<void> {
    return this.render([path], { edit: false });
  }

  /** A tap on a link: pushes the path onto the stack and edits the message. */
  async push(path: string): Promise<void> {
    const current = (await this.state())?.stack ?? [this.def.home];
    await this.render([...current, path], { edit: true });
  }

  /** A tap on Back: pops the stack and edits the message. */
  async pop(): Promise<void> {
    const current = (await this.state())?.stack ?? [this.def.home];
    await this.render(current.length > 1 ? current.slice(0, -1) : current, { edit: true });
  }

  /** Swaps the current path without growing the stack. */
  async swap(path: string): Promise<void> {
    const current = (await this.state())?.stack ?? [this.def.home];
    await this.render([...current.slice(0, -1), path], { edit: true });
  }

  /** Resets the stack to one path and edits the message. */
  reset(path: string): Promise<void> {
    return this.render([path], { edit: true });
  }

  private async render(stack: string[], opts: { edit: boolean; depth?: number }): Promise<void> {
    const { edit, depth = 0 } = opts;
    if (depth > MAX_REDIRECTS) throw new LaunchwrightError('telegram.nav.redirect_loop', `The route "${stack[stack.length - 1]}" redirects in a loop.`, { context: { path: stack[stack.length - 1] } });
    const path = stack[stack.length - 1] as string;
    const match = matchRoute(this.def.routes, path);
    const prev = await this.state();
    if (!match) {
      await this.show({ edit, fresh: false, text: this.ctx.t('telegram.nav.unknown'), keyboard: [], prevMessageId: prev?.messageId });
      await this.save({ stack, ...(prev?.messageId !== undefined ? { messageId: prev.messageId } : {}) });
      return;
    }
    const { route, params } = match;
    if (!(await this.ctx.allows(route.access))) {
      await this.deny({ edit });
      return;
    }
    let data: unknown;
    if (route.load) {
      const loaded = await route.load(this.ctx, { params, nav: this.nav });
      if (isRedirect(loaded)) {
        await this.render([...stack.slice(0, -1), loaded.redirect], { edit, depth: depth + 1 });
        return;
      }
      data = loaded;
    }
    const view = await route.view(this.ctx, { params, data, nav: this.nav });
    const keyboard = keyboardOf(this.ctx, view, stack, this.def.home);
    const messageId = await this.show({ edit, fresh: view.fresh === true, text: view.text, keyboard, prevMessageId: prev?.messageId });
    await this.save({ stack, ...(messageId !== undefined ? { messageId } : {}) });
  }

  /**
   * Edits the screen message, or sends a new one. `edit`: the update is a tap, so the screen may be
   * edited in place. `fresh`: the view asks for a new message all the same. A refused edit falls
   * back to a new message.
   */
  private async show(opts: { edit: boolean; fresh: boolean; text: string; keyboard: ButtonSpec[][]; prevMessageId: number | undefined }): Promise<number | undefined> {
    const { edit, fresh, text, keyboard, prevMessageId } = opts;
    const extra = keyboard.length > 0 ? { keyboard } : {};
    if (edit && !fresh) {
      const id = this.ctx.callbackQuery?.message?.message_id ?? prevMessageId;
      if (id !== undefined) {
        try {
          await this.ctx.edit(text, { ...extra, messageId: id });
          return id;
        } catch (error) {
          if (!(error instanceof TelegramApiError)) throw error;
          this.ctx.log?.debug('telegram.nav.edit_refused', { botId: this.ctx.bot.id, reason: error.reason });
        }
      }
    }
    const sent = await this.ctx.reply(text, extra);
    return sent.message_id;
  }

  /** The access-denied answer: an alert on a tap, a message after text. The stack does not change. */
  private async deny({ edit }: { edit: boolean }): Promise<void> {
    if (edit && this.ctx.callbackQuery) await this.ctx.answer(this.ctx.t('telegram.denied'), { alert: true });
    else await this.ctx.reply(this.ctx.t('telegram.denied'));
  }
}

/** The /help text: one line per command the actor may run, hidden commands left out. */
async function routerHelp(ctx: TgContext, def: RouterDef, entries: Record<string, string>): Promise<string> {
  const lines: string[] = [];
  for (const [name, path] of Object.entries(entries)) {
    if (name === 'help') continue;
    const match = findRoute(def.routes, path) ?? matchRoute(def.routes, path);
    if (match && !(await ctx.allows(match.route.access))) continue;
    lines.push(`/${name}`);
  }
  return lines.join('\n');
}

/** True when the update is a text message that is not a command, routed to the current screen's `onText`. */
async function handlePrompt(ctx: TgContext, def: RouterDef): Promise<boolean> {
  if (ctx.kind !== 'message' || ctx.text === undefined || parseCommand(ctx.text)) return false;
  const state = await ctx.session(NAV_SESSION).get<NavState>();
  const path = state?.stack[state.stack.length - 1];
  if (path === undefined) return false;
  const match = findRoute(def.routes, path);
  if (!match || match.route.prompt !== true || !match.route.onText) return false;
  if (!(await ctx.allows(match.route.access))) return false;
  const nav = new Navigator(ctx, def).nav;
  await match.route.onText(ctx, { params: match.params, text: ctx.text, nav });
  return true;
}

/**
 * The "/" menu of a router. Each command of `commands` gets an entry with the description key
 * `telegram.menu.<command>` and the access rule of its route, so the menu follows the router with
 * no second list. An explicit `menu` entry for a command wins and is not duplicated.
 */
function routerMenu(def: RouterDef): MenuEntry[] {
  const named = new Set((def.menu ?? []).map((entry) => entry.command));
  const out: MenuEntry[] = [...(def.menu ?? [])];
  let priority = ROUTER_MENU_PRIORITY;
  for (const [command, path] of Object.entries(def.commands ?? {})) {
    if (named.has(command)) continue;
    const access = findRoute(def.routes, path)?.route.access;
    out.push({ command, description: `telegram.menu.${command}`, priority, ...(access !== undefined ? { access } : {}) });
    priority += 1;
  }
  return out;
}

/** Builds a feature from a route table: the nav actions, the entry commands, /start, /help and prompts. */
export function defineRouter(def: RouterDef): FeatureDef {
  if (!NAME.test(def.name)) throw new LaunchwrightError('telegram.router.name', `Router name "${def.name}" must be lower case, a letter first, at most 32 characters.`, { context: { name: def.name } });
  if (!def.routes.some((r) => r.path === def.home)) throw new LaunchwrightError('telegram.router.home', `Router "${def.name}" has no route for its home path "${def.home}".`, { context: { name: def.name, home: def.home } });
  const deepLink = def.deepLink ?? defaultDeepLink;
  const entries: Record<string, string> = { start: def.commands?.start ?? def.home, ...def.commands };

  const commands: Record<string, Handler> = {};
  for (const [name, path] of Object.entries(entries)) {
    commands[name] = async (ctx) => {
      const navigator = new Navigator(ctx, def);
      if (name === 'start') {
        const payload = ctx.command?.args.trim();
        const target = payload ? (findRoute(def.routes, deepLink(payload)) ? deepLink(payload) : def.home) : path;
        await navigator.enter(target);
        return;
      }
      await navigator.enter(path);
    };
  }
  if (!('help' in commands)) {
    commands.help = async (ctx) => {
      const text = await routerHelp(ctx, def, entries);
      await ctx.reply(text.length > 0 ? text : ctx.t('telegram.nav.no_help'));
    };
  }

  // The handlers do not answer the tap: a successful render leaves the router to answer it empty,
  // and a denied render answers with the alert. An early answer would swallow that alert.
  const actions: Record<string, Handler> = {
    [NAV_GO]: async (ctx) => {
      const path = ctx.callback?.args[0];
      if (path !== undefined) await new Navigator(ctx, def).push(path);
    },
    [NAV_BACK]: (ctx) => new Navigator(ctx, def).pop(),
    [NAV_HOME]: (ctx) => new Navigator(ctx, def).reset(def.home),
  };

  const messages: MessageDef[] = [
    {
      priority: PROMPT_PRIORITY,
      run: async (ctx, next) => {
        if (!(await handlePrompt(ctx, def))) await next();
      },
    },
  ];

  return defineFeature({
    name: def.name,
    ...(def.access !== undefined ? { access: def.access } : {}),
    ...(def.namespaces !== undefined ? { namespaces: def.namespaces } : {}),
    commands,
    actions,
    messages,
    ...(def.help !== undefined ? { help: def.help } : {}),
    menu: routerMenu(def),
  });
}

const CMD = /^[a-z][a-z0-9_]{0,31}$/;

/** A title from a command name: the first letter upper case, `_` becomes a space. */
function titleOf(command: string): string {
  const words = command.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The screen body as a view. A full view passes through; a `buttons(...)` result gets a title. */
function bodyView(command: string, body: ScreenView | { rows?: readonly (readonly ButtonSpec[])[] }): ScreenView {
  if ('text' in body && typeof body.text === 'string') return body;
  return { text: titleOf(command), ...(body.rows !== undefined ? { rows: body.rows } : {}) };
}

/**
 * A one-command router: `/name` opens a single screen. The body is a `ScreenView`, a `buttons(...)`
 * grid, or a view function. This is the whole UI of a one-screen bot, so it owns /start too.
 */
export function command(name: string, body: ScreenView | { rows?: readonly (readonly ButtonSpec[])[] } | ((ctx: TgContext, args: ScreenArgs) => ScreenView | Promise<ScreenView>)): FeatureDef {
  const cmd = name.replace(/^\//, '');
  if (!CMD.test(cmd)) throw new LaunchwrightError('telegram.command.name', `Command "${name}" must be lower case, a letter first, at most 32 characters.`, { context: { name } });
  const view = typeof body === 'function' ? body : () => bodyView(cmd, body);
  return defineRouter({ name: cmd, home: cmd, routes: [route(cmd, { view })], commands: { [cmd]: cmd } });
}

// The Telegram feature of the status bot: the group join and leave, and the commands of the chats.
// A command answers in the chat where it ran. An owner command checks the sender against
// `opsStatus.owners` through the telegram access policy, and refuses others with one line.
import type { Clock } from '@launchwrighthq/kernel';
import type { OpsStatusConfig } from '../config.mts';
import type { StatusApp } from './app.mts';
import { ALERTS_USAGE, alertsPatch, chatSummary, durationMs, timeIn } from './bot-alerts.mts';
import { type ErrorLogs, errorsReply, errorsWindow, ERRORS_USAGE } from './bot-errors.mts';
import type { OwnerRule, StatusBotCtx, StatusBotFeature, StatusBotHandler } from './bot-peers.mts';
import type { StatusChatStore, StatusMuteStore } from './chats.mts';

/** The name of the status bot: features select it by this name. */
export const STATUS_BOT = 'status';
export const NOT_OWNER = 'Only an owner can run this command.';
export const JOIN_HINT = 'An owner can turn alerts on with /alerts on';
/** The longest mute. */
export const MUTE_MAX_MS = 7 * 86_400_000;

/** The statuses of `my_chat_member` in which the bot is in the chat. */
const PRESENT = new Set(['member', 'administrator', 'creator', 'restricted']);

export interface StatusBotDeps {
  config: Pick<OpsStatusConfig, 'chatId' | 'owners' | 'timezone' | 'errorsQuery'>;
  chats: StatusChatStore;
  mutes: StatusMuteStore;
  status: Pick<StatusApp, 'board' | 'sweep'>;
  /** The log driver of `/errors`, or the line that says why there is none. */
  logs: () => Promise<ErrorLogs>;
  clock: Pick<Clock, 'date'>;
}

/** The access rule of the owner commands. With no owners, nobody passes. */
export function ownerRule(owners: readonly number[] = []): OwnerRule {
  return { test: (actor) => actor.userId !== undefined && owners.includes(actor.userId) };
}

interface CommandSpec {
  usage: string;
  does: string;
  owner: boolean;
  run: (ctx: StatusBotCtx, args: string, deps: StatusBotDeps) => Promise<string | undefined>;
}

const MUTE_USAGE = 'Usage: /mute <key-pattern> <duration>, for example /mute probe.vast/* 1h. At most 7d.';

/** The commands in /help order. `run` gives the reply, or undefined when it answered itself. */
const COMMANDS: Record<string, CommandSpec> = {
  alerts: { usage: '/alerts on|off|level|sources|quiet', does: 'set what this chat gets', owner: true, run: alerts },
  mute: { usage: '/mute <key-pattern> <duration>', does: 'hold back matching events in every chat', owner: true, run: mute },
  unmute: { usage: '/unmute <key-pattern>', does: 'end a mute', owner: true, run: unmute },
  mutes: { usage: '/mutes', does: 'list the active mutes', owner: false, run: listMutes },
  status: { usage: '/status', does: 'post the board here', owner: false, run: board },
  sweep: { usage: '/sweep', does: 'probe every supplier now', owner: true, run: sweep },
  errors: { usage: '/errors [window]', does: 'the most frequent error lines per service', owner: true, run: errors },
  help: { usage: '/help', does: 'the commands that you may run', owner: false, run: help },
};

/** The chat row of a command, made when the chat has none or the bot was removed from it. */
async function chatOf(ctx: StatusBotCtx, deps: StatusBotDeps): Promise<string> {
  const id = String(ctx.chatId);
  if (id === deps.config.chatId) {
    if (!(await deps.chats.get(id))) await deps.chats.ensureHome(id);
    return id;
  }
  const row = await deps.chats.get(id);
  if (!row || row.state === 'removed') await deps.chats.join(id, ctx.chat?.title ?? null);
  return id;
}

async function alerts(ctx: StatusBotCtx, args: string, deps: StatusBotDeps): Promise<string> {
  const patch = alertsPatch(args);
  if (!patch) return ALERTS_USAGE;
  const chat = await deps.chats.update(await chatOf(ctx, deps), patch);
  return chat ? chatSummary(chat, deps.config.timezone) : ALERTS_USAGE;
}

async function mute(ctx: StatusBotCtx, args: string, deps: StatusBotDeps): Promise<string> {
  const [pattern, duration, ...rest] = args.trim().split(/\s+/);
  const ms = duration === undefined ? undefined : durationMs(duration);
  if (!pattern || ms === undefined || ms > MUTE_MAX_MS || rest.length > 0 || ctx.userId === undefined) return MUTE_USAGE;
  const until = new Date(deps.clock.date().getTime() + ms);
  await deps.mutes.add(pattern, until, ctx.userId);
  return `Muted ${pattern} until ${timeIn(until, deps.config.timezone)}.`;
}

async function unmute(_ctx: StatusBotCtx, args: string, deps: StatusBotDeps): Promise<string> {
  const pattern = args.trim();
  if (pattern === '' || /\s/.test(pattern)) return 'Usage: /unmute <key-pattern>';
  return (await deps.mutes.remove(pattern)) ? `Unmuted ${pattern}.` : `No mute has the pattern ${pattern}.`;
}

async function listMutes(_ctx: StatusBotCtx, _args: string, deps: StatusBotDeps): Promise<string> {
  const active = await deps.mutes.active(deps.clock.date());
  if (active.length === 0) return 'No mute is active.';
  return ['Active mutes:', ...active.map((m) => `${m.pattern} until ${timeIn(m.until, deps.config.timezone)}, set by ${m.setBy}`)].join('\n');
}

async function board(ctx: StatusBotCtx, _args: string, deps: StatusBotDeps): Promise<undefined> {
  await deps.status.board(String(ctx.chatId));
  return undefined;
}

async function sweep(_ctx: StatusBotCtx, _args: string, deps: StatusBotDeps): Promise<string> {
  const run = await deps.status.sweep();
  if (run.action === 'busy') return 'A sweep or a run is going on. Its board follows when it ends.';
  return `Sweep done: ${run.results.length} probes read, ${run.events.length} events.`;
}

async function errors(_ctx: StatusBotCtx, args: string, deps: StatusBotDeps): Promise<string> {
  const window = errorsWindow(args);
  if (!window) return ERRORS_USAGE;
  return errorsReply(await deps.logs(), deps.config.errorsQuery, window, deps.clock);
}

async function help(ctx: StatusBotCtx, _args: string, deps: StatusBotDeps): Promise<string> {
  const owner = await ctx.allows(ownerRule(deps.config.owners));
  const lines = Object.values(COMMANDS)
    .filter((c) => owner || !c.owner)
    .map((c) => `${c.usage}: ${c.does}`);
  return ['Commands:', ...lines].join('\n');
}

/** One command: the owner check, then the command, then its reply in the same chat. */
function handler(spec: CommandSpec, deps: StatusBotDeps): StatusBotHandler {
  return async (ctx) => {
    if (ctx.chatId === undefined) return;
    if (spec.owner && !(await ctx.allows(ownerRule(deps.config.owners)))) {
      await ctx.reply(NOT_OWNER);
      return;
    }
    const reply = await spec.run(ctx, ctx.command?.args ?? '', deps);
    if (reply !== undefined) await ctx.reply(reply);
  };
}

/**
 * The bot joined or left a group or a channel. A join adds the chat in the `off` state and posts
 * the hint once; the home chat keeps its row. A leave or a removal turns the row `removed`.
 */
async function membership(ctx: StatusBotCtx, deps: StatusBotDeps): Promise<void> {
  const update = ctx.update.my_chat_member;
  if (!update || update.chat.type === 'private') return;
  const id = String(update.chat.id);
  if (!PRESENT.has(update.new_chat_member.status)) {
    await deps.chats.remove(id);
    return;
  }
  if (id === deps.config.chatId) {
    await deps.chats.ensureHome(id);
    return;
  }
  const { joined } = await deps.chats.join(id, update.chat.title ?? null);
  if (joined) await ctx.reply(JOIN_HINT);
}

/** The feature of the status bot. It runs on the bot `STATUS_BOT` only. */
export function statusBotFeature(deps: StatusBotDeps): StatusBotFeature {
  const commands = Object.fromEntries(Object.entries(COMMANDS).map(([name, spec]) => [name, handler(spec, deps)]));
  return { name: 'ops-status', bots: [STATUS_BOT], commands, updates: { my_chat_member: (ctx) => membership(ctx, deps) } };
}

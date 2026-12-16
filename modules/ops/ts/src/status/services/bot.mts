// The Telegram feature of the status bot: the group join and leave, and the commands of the chats.
// A command answers in the chat where it ran. An owner command checks the sender against
// `opsStatus.owners` through the telegram access policy, and refuses others with one line.
import { type Clock, escapeHtml } from '@launchwrighthq/kernel';
import type { OpsStatusConfig } from '../config.mts';
import type { StatusApp } from './app.mts';
import { ALERTS_USAGE, alertsPatch, chatSummary, durationMs, timeIn } from './bot-alerts.mts';
import { type ErrorLogs, errorsReply, errorsWindow, ERRORS_USAGE } from './bot-errors.mts';
import type { OwnerRule, StatusBotCtx, StatusBotFeature, StatusBotHandler } from './bot-peers.mts';
import type { StatusChatStore, StatusMuteStore } from './chats.mts';

/** The name of the status bot: features select it by this name. */
export const STATUS_BOT = 'status';
export const NOT_OWNER = '⛔ Only an owner can run this command.';
export const JOIN_HINT = '👋 <b>Status bot is here. Alerts are off.</b>\n\nAn owner turns them on with /alerts on';
/** Every reply of the status bot is HTML with each value escaped. */
export const REPLY_HTML = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } } as const;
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
  /** The heading of the command in /help. */
  group: 'Alerts' | 'Mutes' | 'Status';
  run: (ctx: StatusBotCtx, args: string, deps: StatusBotDeps) => Promise<string | undefined>;
}

const MUTE_USAGE = 'Usage: /mute <key-pattern> <duration>, for example /mute probe.vast/* 1h. At most 7d.';

/** The commands in /help order. `run` gives the reply, or undefined when it answered itself. */
const COMMANDS: Record<string, CommandSpec> = {
  alerts: { usage: '/alerts on|off|level|sources|quiet', does: 'set what this chat gets', owner: true, group: 'Alerts', run: alerts },
  mute: { usage: '/mute <key-pattern> <duration>', does: 'hold back matching events in every chat', owner: true, group: 'Mutes', run: mute },
  unmute: { usage: '/unmute <key-pattern>', does: 'end a mute', owner: true, group: 'Mutes', run: unmute },
  mutes: { usage: '/mutes', does: 'list the active mutes', owner: false, group: 'Mutes', run: listMutes },
  status: { usage: '/status', does: 'post the board here', owner: false, group: 'Status', run: board },
  sweep: { usage: '/sweep', does: 'probe every supplier now', owner: true, group: 'Status', run: sweep },
  errors: { usage: '/errors [window]', does: 'the most frequent error lines per service', owner: true, group: 'Status', run: errors },
  help: { usage: '/help', does: 'the commands that you may run', owner: false, group: 'Status', run: help },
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
  if (!patch) return escapeHtml(ALERTS_USAGE);
  const chat = await deps.chats.update(await chatOf(ctx, deps), patch);
  return chat ? chatSummary(chat, deps.config.timezone, patch) : escapeHtml(ALERTS_USAGE);
}

async function mute(ctx: StatusBotCtx, args: string, deps: StatusBotDeps): Promise<string> {
  const [pattern, duration, ...rest] = args.trim().split(/\s+/);
  const ms = duration === undefined ? undefined : durationMs(duration);
  if (!pattern || ms === undefined || ms > MUTE_MAX_MS || rest.length > 0 || ctx.userId === undefined) return escapeHtml(MUTE_USAGE);
  const until = new Date(deps.clock.date().getTime() + ms);
  await deps.mutes.add(pattern, until, ctx.userId);
  return mutedReply(pattern, until, deps.config.timezone);
}

/** The reply to `/mute`. */
export function mutedReply(pattern: string, until: Date, timezone: string): string {
  return `🔕 <b>Muted</b> <code>${escapeHtml(pattern)}</code>\n\nUntil ${escapeHtml(timeIn(until, timezone))}.`;
}

async function unmute(_ctx: StatusBotCtx, args: string, deps: StatusBotDeps): Promise<string> {
  const pattern = args.trim();
  if (pattern === '' || /\s/.test(pattern)) return escapeHtml('Usage: /unmute <key-pattern>');
  const code = `<code>${escapeHtml(pattern)}</code>`;
  return (await deps.mutes.remove(pattern)) ? `🔔 Unmuted ${code}.` : `No mute has the pattern ${code}.`;
}

async function listMutes(_ctx: StatusBotCtx, _args: string, deps: StatusBotDeps): Promise<string> {
  return mutesReply(await deps.mutes.active(deps.clock.date()), deps.config.timezone);
}

/** The reply to `/mutes`: the head, an empty line, then one line per mute. */
export function mutesReply(active: ReadonlyArray<{ pattern: string; until: Date; setBy: number }>, timezone: string): string {
  if (active.length === 0) return 'No mute is active.';
  const line = (m: (typeof active)[number]): string => `<code>${escapeHtml(m.pattern)}</code> until ${escapeHtml(timeIn(m.until, timezone))}, set by ${m.setBy}`;
  return ['🔕 <b>Active mutes</b>', '', ...active.map(line)].join('\n');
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
  if (!window) return escapeHtml(ERRORS_USAGE);
  return errorsReply(await deps.logs(), deps.config.errorsQuery, window, deps.clock);
}

async function help(ctx: StatusBotCtx, _args: string, deps: StatusBotDeps): Promise<string> {
  return helpText((await ctx.allows(ownerRule(deps.config.owners))) ? 'owner' : 'anyone');
}

/** The reply to `/help`: the commands that an owner, or anyone, may run, by group. */
export function helpText(owner: 'owner' | 'anyone'): string {
  const shown = Object.values(COMMANDS).filter((c) => owner === 'owner' || !c.owner);
  const out = ['ℹ️ <b>Commands</b>'];
  for (const group of [...new Set(shown.map((c) => c.group))]) {
    out.push('', `<b>${group}</b>`, ...shown.filter((c) => c.group === group).map((c) => escapeHtml(`${c.usage}: ${c.does}`)));
  }
  return out.join('\n');
}

/** One command: the owner check, then the command, then its reply in the same chat. */
function handler(spec: CommandSpec, deps: StatusBotDeps): StatusBotHandler {
  return async (ctx) => {
    if (ctx.chatId === undefined) return;
    if (spec.owner && !(await ctx.allows(ownerRule(deps.config.owners)))) {
      await ctx.reply(NOT_OWNER, REPLY_HTML);
      return;
    }
    const reply = await spec.run(ctx, ctx.command?.args ?? '', deps);
    if (reply !== undefined) await ctx.reply(reply, REPLY_HTML);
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
  if (joined) await ctx.reply(JOIN_HINT, REPLY_HTML);
}

/** The feature of the status bot. It runs on the bot `STATUS_BOT` only. */
export function statusBotFeature(deps: StatusBotDeps): StatusBotFeature {
  const commands = Object.fromEntries(Object.entries(COMMANDS).map(([name, spec]) => [name, handler(spec, deps)]));
  return { name: 'ops-status', bots: [STATUS_BOT], commands, updates: { my_chat_member: (ctx) => membership(ctx, deps) } };
}

// The `/alerts` command of the status bot: the state, the level, the sources and the quiet hours
// of the chat where it runs. The parsers of a duration and a time line live here too.
import { escapeHtml } from '@launchwrighthq/kernel';
import { SEVERITIES, type Severity } from '../../drivers/alerts/contract.mts';
import type { ChatPatch, StatusChat } from './chats.mts';
import { SEVERITY_EMOJI } from './layout.mts';

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** The ms of a duration such as `30m`, `2h` or `7d`. Undefined for another text or zero. */
export function durationMs(text: string): number | undefined {
  const m = /^(\d{1,6})([mhd])$/.exec(text.trim());
  if (!m) return undefined;
  const ms = Number(m[1]) * (UNIT_MS[m[2] as string] as number);
  return ms > 0 ? ms : undefined;
}

/** `YYYY-MM-DD HH:MM <zone>` of `at` in the IANA zone `timezone`. */
export function timeIn(at: Date, timezone: string): string {
  const text = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
  return `${text} ${timezone}`;
}

export const ALERTS_USAGE = [
  'Usage:',
  '/alerts on',
  '/alerts off',
  '/alerts level <info|warning|critical>',
  '/alerts sources <list|all>, for example /alerts sources uptime,probe',
  '/alerts quiet <HH-HH|off>, for example /alerts quiet 22-07',
].join('\n');

const SOURCE = /^[a-z][a-z0-9_.-]{0,63}$/;

/** The chat change that the arguments of `/alerts` name, or undefined when they name none. */
export function alertsPatch(args: string): ChatPatch | undefined {
  const [verb, value, ...rest] = args.trim().split(/\s+/);
  if (rest.length > 0) return undefined;
  if ((verb === 'on' || verb === 'off') && value === undefined) return { state: verb };
  if (value === undefined) return undefined;
  if (verb === 'level') return SEVERITIES.includes(value as Severity) ? { level: value as Severity } : undefined;
  if (verb === 'sources') {
    if (value === 'all') return { sources: 'all' };
    const list = value.split(',').filter((s) => s !== '');
    return list.length > 0 && list.every((s) => SOURCE.test(s)) ? { sources: [...new Set(list)] } : undefined;
  }
  if (verb === 'quiet') return quietPatch(value);
  return undefined;
}

function quietPatch(value: string): ChatPatch | undefined {
  if (value === 'off') return { quietFrom: null, quietTo: null };
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(value);
  if (!m) return undefined;
  const from = Number(m[1]);
  const to = Number(m[2]);
  return from <= 23 && to <= 23 && from !== to ? { quietFrom: from, quietTo: to } : undefined;
}

const hour = (h: number): string => String(h).padStart(2, '0');

/** The head line of a reply to `/alerts`: quiet hours, or the state of the chat. */
function summaryHead(chat: StatusChat, quiet: string, patch: ChatPatch | undefined): string {
  if (patch !== undefined && 'quietFrom' in patch) return `🌙 <b>Quiet hours ${quiet === 'off' ? 'off' : escapeHtml(quiet)}</b>`;
  return chat.state === 'on' ? '🔔 <b>Alerts on for this chat</b>' : '🔕 <b>Alerts off for this chat</b>';
}

/** The settings of a chat after a change, in HTML: a head line with its emoji, then one line per setting. */
export function chatSummary(chat: StatusChat, timezone: string, patch?: ChatPatch): string {
  const quiet = chat.quietFrom === null || chat.quietTo === null ? 'off' : `${hour(chat.quietFrom)}-${hour(chat.quietTo)} ${timezone}`;
  const level = chat.level === 'critical' ? 'critical only' : `${chat.level} and up`;
  return [
    summaryHead(chat, quiet, patch),
    `Level: ${SEVERITY_EMOJI[chat.level]} ${level}`,
    `Sources: ${escapeHtml(chat.sources === 'all' ? 'all' : chat.sources.join(', '))}`,
    `Quiet hours: ${escapeHtml(quiet)}`,
  ].join('\n');
}

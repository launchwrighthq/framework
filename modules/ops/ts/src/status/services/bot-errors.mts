// The `/errors [window]` command of the status bot: the most frequent error lines per service in
// the window, read through the query of the observe log driver.
import { type Clock, escapeHtml } from '@launchwrighthq/kernel';
import { durationMs } from './bot-alerts.mts';
import type { LogLine, LogRead } from './bot-peers.mts';
import { cutMessage } from './deliver.mts';

/** The window of `/errors` without an argument. */
export const ERRORS_DEFAULT_WINDOW = '15m';
/** The longest window of `/errors`. */
export const ERRORS_MAX_WINDOW_MS = 86_400_000;
/** The most messages per service. */
export const ERRORS_TOP = 10;
/** The most lines that one `/errors` reads. */
export const ERRORS_READ_LIMIT = 5_000;
const MESSAGE_CAP = 200;

/** A log driver that reads lines back, or the line that says why there is none. */
export type ErrorLogs = { name: string; query(q: LogRead): Promise<LogLine[]> } | string;

export const ERRORS_USAGE = `Usage: /errors [window], for example /errors 2h. Default ${ERRORS_DEFAULT_WINDOW}, at most 24h.`;

/** The window of the arguments of `/errors` in ms, or undefined when it is not a duration up to 24h. */
export function errorsWindow(args: string): { text: string; ms: number } | undefined {
  const text = args.trim() === '' ? ERRORS_DEFAULT_WINDOW : args.trim();
  const ms = durationMs(text);
  return ms !== undefined && ms <= ERRORS_MAX_WINDOW_MS ? { text, ms } : undefined;
}

/** Reads the lines of `text`, the query of the error lines, in the window and gives the report text. */
export async function errorsReply(logs: ErrorLogs, text: string, window: { text: string; ms: number }, clock: Pick<Clock, 'date'>): Promise<string> {
  if (typeof logs === 'string') return escapeHtml(logs);
  const until = clock.date();
  const lines = await logs.query({ text, since: new Date(until.getTime() - window.ms), until, limit: ERRORS_READ_LIMIT });
  return errorReport(lines, window.text);
}

const clip = (text: string): string => (text.length > MESSAGE_CAP ? `${text.slice(0, MESSAGE_CAP - 3)}...` : text);

/**
 * The report in HTML: a bold head line, then per service its error count and its `ERRORS_TOP` most frequent
 * messages with their counts. Services go by count, the most first. Cut at the Telegram limit.
 * A read of `ERRORS_READ_LIMIT` lines says that older lines were not read.
 */
export function errorReport(lines: readonly LogLine[], window: string): string {
  const services = new Map<string, Map<string, number>>();
  let total = 0;
  for (const line of lines) {
    if (line.level.toLowerCase() !== 'error') continue;
    total += 1;
    const service = typeof line.fields.service === 'string' && line.fields.service !== '' ? line.fields.service : 'unknown';
    const counts = services.get(service) ?? new Map<string, number>();
    const msg = line.msg.replace(/\s+/g, ' ').trim();
    counts.set(msg, (counts.get(msg) ?? 0) + 1);
    services.set(service, counts);
  }
  if (total === 0) return `No error lines in the last ${escapeHtml(window)}.`;
  const out = [`<b>Errors in the last ${escapeHtml(window)}: ${total} lines</b>`];
  if (lines.length >= ERRORS_READ_LIMIT) out.push(`Only the newest ${ERRORS_READ_LIMIT} lines were read.`);
  const byCount = (a: [string, number], b: [string, number]): number => b[1] - a[1] || a[0].localeCompare(b[0]);
  const sum = (m: Map<string, number>): number => [...m.values()].reduce((s, n) => s + n, 0);
  const ranked = [...services].map(([name, m]) => [name, sum(m), m] as const).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [service, count, messages] of ranked) {
    out.push('', `<b>${escapeHtml(service)}</b>: ${count} errors`);
    for (const [msg, n] of [...messages].sort(byCount).slice(0, ERRORS_TOP)) out.push(`${n} x ${escapeHtml(clip(msg))}`);
  }
  return cutMessage(out.join('\n'));
}

// The Telegram text of status events: one message per event, the cut at the Telegram limit and
// the fold of a burst into one message.
import { TELEGRAM_TEXT_LIMIT } from './message.mts';
import type { StatusEvent } from './event.mts';
import { escapeHtml } from './telegram.mts';

/** One run sends at most this many events alone to one chat. The rest share one fold message. */
export const FOLD_AFTER = 10;

// Caps in plain characters before escaping. An escaped character takes 6 characters at most, so
// each line stays under the limit and the cut can always end at a line.
const TITLE_CAP = 200;
const LINE_CAP = 500;
const LINK_CAP = 500;

const clip = (text: string, cap: number): string => (text.length > cap ? `${text.slice(0, cap - 3)}...` : text);

/** The first word of a message: the severity in capitals, or `RESOLVED`. */
export function markOf(event: Pick<StatusEvent, 'severity' | 'state'>): string {
  return event.state === 'resolved' ? 'RESOLVED' : event.severity.toUpperCase();
}

/** Splits plain text into lines of `LINE_CAP` characters at most. */
function plainLines(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    for (let i = 0; i === 0 || i < line.length; i += LINE_CAP) out.push(line.slice(i, i + LINE_CAP));
  }
  return out;
}

/** The head line of an event: the mark, the source and the title. */
function headLine(event: StatusEvent): string {
  return `<b>${markOf(event)}</b> ${escapeHtml(event.source)}: ${escapeHtml(clip(event.title, TITLE_CAP))}`;
}

/**
 * One event as Telegram HTML: the mark and `source: title`, the body, the labels in key order and
 * the link. Every value is escaped. The text is cut at the Telegram limit.
 */
export function formatEvent(event: StatusEvent): string {
  const lines = [headLine(event)];
  if (event.body !== undefined && event.body.trim() !== '') lines.push(...plainLines(event.body.trim()).map(escapeHtml));
  const labels = Object.entries(event.labels ?? {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [k, v] of labels) lines.push(`<i>${escapeHtml(clip(`${k}=${v}`, LINE_CAP))}</i>`);
  if (event.link !== undefined) lines.push(escapeHtml(clip(event.link, LINK_CAP)));
  return cutMessage(lines.join('\n'));
}

/**
 * Cuts a text over `limit` characters at a line end, and ends it with the line `... N more lines`.
 * A text within the limit comes back as it is.
 */
export function cutMessage(text: string, limit = TELEGRAM_TEXT_LIMIT): string {
  if (text.length <= limit) return text;
  const lines = text.split('\n');
  let kept = lines.length - 1;
  const cut = (k: number): string => `${lines.slice(0, k).join('\n')}\n... ${lines.length - k} more lines`;
  while (kept > 1 && cut(kept).length > limit) kept -= 1;
  return cut(kept);
}

/** One message with one line per event: the mark, the source and the title. */
export function foldMessage(events: readonly StatusEvent[]): string {
  return cutMessage([`<b>${events.length} more events</b>`, ...events.map(headLine)].join('\n'));
}

/** One message to send to a chat: its HTML and the items it carries. */
export interface Outgoing<T> {
  html: string;
  items: T[];
  /** True for a fold message. */
  folded: boolean;
}

/**
 * The messages of one chat for the events of one run: the first `FOLD_AFTER` alone, and when
 * there are more, the rest in one fold message.
 */
export function planChat<T extends { event: StatusEvent }>(items: readonly T[]): Array<Outgoing<T>> {
  const alone = items.length > FOLD_AFTER ? items.slice(0, FOLD_AFTER) : items;
  const out: Array<Outgoing<T>> = alone.map((item) => ({ html: formatEvent(item.event), items: [item], folded: false }));
  const rest = items.slice(alone.length);
  if (rest.length > 0) out.push({ html: foldMessage(rest.map((i) => i.event)), items: [...rest], folded: true });
  return out;
}

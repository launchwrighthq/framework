// The Telegram text of status events: one message per event, the resolved edit and reply, the cut
// at the Telegram limit and the fold of a burst into one message.
import type { StatusEvent } from './event.mts';
import { clip, clockText, durationText, emojiOf, hashtag, headLine, keyLine, LINE_CAP, labelLine, linkLine, RESOLVED_EMOJI, spanText, titleLine } from './layout.mts';
import { TELEGRAM_TEXT_LIMIT } from './message.mts';
import { escapeHtml } from './telegram.mts';

/** One run sends at most this many events alone to one chat. The rest share one fold message. */
export const FOLD_AFTER = 10;

/** When a fault started and when it resolved. */
export interface ResolvedSpan {
  since: Date;
  at: Date;
}

/** The mark of a message: the severity in capitals, or `RESOLVED`. */
export function markOf(event: Pick<StatusEvent, 'severity' | 'state'>): string {
  return event.state === 'resolved' ? 'RESOLVED' : event.severity.toUpperCase();
}

const eventHead = (event: StatusEvent): string => headLine(emojiOf(event), markOf(event), event.source);

/** Splits plain text into escaped lines of `LINE_CAP` plain characters at most. */
function factLines(text: string): string[] {
  const out: string[] = [];
  for (const line of text.trim().split(/\r?\n/)) {
    for (let i = 0; i === 0 || i < line.length; i += LINE_CAP) out.push(escapeHtml(line.slice(i, i + LINE_CAP)));
  }
  return out;
}

/** The fact lines that fit in `budget` characters, with `... N more lines` when some do not. A mail body goes in an expandable quote. */
function fitFacts(lines: string[], budget: number, quote: boolean): string[] {
  const wrap = (kept: string[]): string[] => (quote && kept.length > 0 ? [`<blockquote expandable>${kept.join('\n')}</blockquote>`] : kept);
  const size = (kept: string[]): number => wrap(kept).join('\n').length + 1;
  if (lines.length === 0 || size(lines) <= budget) return wrap(lines);
  const reserve = size([`... ${lines.length} more lines`]);
  if (budget < reserve) return [];
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 + reserve > budget) break;
    kept.push(line);
    used += line.length + 1;
  }
  return wrap([...kept, `... ${lines.length - kept.length} more lines`]);
}

/** Joins the parts and fits the facts between the top and the tail, so the mute key always stays. */
function compose(top: string[], facts: string[], tail: string[], quote: boolean): string {
  const frame = [...top, ...tail].join('\n').length;
  return cutMessage([...top, ...fitFacts(facts, TELEGRAM_TEXT_LIMIT - frame, quote), ...tail].join('\n'));
}

/**
 * One event as Telegram HTML: the head line with the severity emoji and the source hashtag, the
 * bold title, the facts, the labels, the named link and the mute key. With `resolved`, the head
 * strikes the severity through and a last line says when the fault resolved. Every value is
 * escaped, and the text stays within the Telegram limit.
 */
export function formatEvent(event: StatusEvent, resolved?: ResolvedSpan): string {
  const head = resolved === undefined ? eventHead(event) : `${RESOLVED_EMOJI} <s>${event.severity.toUpperCase()}</s> <b>RESOLVED</b>  ${hashtag(event.source)}`;
  const mail = event.source === 'mail';
  const from = mail ? event.labels?.from : undefined;
  const top = [head, titleLine(event.title), ...(from === undefined ? [] : [`From ${escapeHtml(clip(from, LINE_CAP))}`])];
  const facts = event.body === undefined || event.body.trim() === '' ? [] : factLines(event.body);
  const tail = [labelLine(event), linkLine(event.source, event.link), keyLine(event.key)].filter((l): l is string => l !== undefined);
  if (resolved !== undefined) tail.push(`<i>${RESOLVED_EMOJI} Resolved ${clockText(resolved.at)} UTC, after ${durationText(resolved.at.getTime() - resolved.since.getTime())}</i>`);
  return compose(top, facts, tail, mail);
}

/** The reply to a resolved alert: the head line, the title of the recovery, and how long the fault lasted. */
export function resolvedReply(event: StatusEvent, span: ResolvedSpan): string {
  const lasted = `Down for ${durationText(span.at.getTime() - span.since.getTime())}, ${spanText(span.since, span.at)}`;
  return cutMessage([headLine(RESOLVED_EMOJI, 'RESOLVED', event.source), titleLine(event.title), lasted].join('\n'));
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

/** One line of a fold message: the emoji, the hashtag and the title. */
function foldLine(event: StatusEvent): string {
  return `${emojiOf(event)} ${hashtag(event.source)} ${escapeHtml(clip(event.title, 200))}`;
}

/** One message with one line per event, under the head `📦 N more events`. */
export function foldMessage(events: readonly StatusEvent[]): string {
  return cutMessage([`📦 <b>${events.length} more events</b>`, ...events.map(foldLine)].join('\n'));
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
 * there are more, the rest in one fold message. An item with `html` sends that text alone.
 */
export function planChat<T extends { event: StatusEvent; html?: string }>(items: readonly T[]): Array<Outgoing<T>> {
  const alone = items.length > FOLD_AFTER ? items.slice(0, FOLD_AFTER) : items;
  const out: Array<Outgoing<T>> = alone.map((item) => ({ html: item.html ?? formatEvent(item.event), items: [item], folded: false }));
  const rest = items.slice(alone.length);
  if (rest.length > 0) out.push({ html: foldMessage(rest.map((i) => i.event)), items: [...rest], folded: true });
  return out;
}

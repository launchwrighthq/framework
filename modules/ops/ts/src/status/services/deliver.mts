// The Telegram text of status events: one message per event, the resolved edit and reply, the cut
// at the Telegram limit and the fold of a burst into one message.
import type { StatusEvent } from './event.mts';
import { clip, clockText, durationText, emojiOf, hashtag, headLine, keyLine, LINE_CAP, labelLines, linkLine, RESOLVED_EMOJI, SEVERITY_EMOJI, sections, spanText, titleLine } from './layout.mts';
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

/** Joins the sections and fits the facts between the head and the footer, so the mute key always stays. */
function compose(head: string[], facts: string[], tail: ReadonlyArray<readonly string[]>, quote: boolean): string {
  const frame = sections(head, ...tail).length + 2;
  return cutMessage(sections(head, fitFacts(facts, TELEGRAM_TEXT_LIMIT - frame, quote), ...tail));
}

/**
 * One event as Telegram HTML in three sections: the head (the severity emoji, the hashtag and the
 * bold title), the facts, and the footer (one line per label, the named link and the mute key).
 * With `resolved`, the head says RESOLVED and a last section says what the severity was and when
 * the fault resolved. Every value is escaped, and the text stays within the Telegram limit.
 */
export function formatEvent(event: StatusEvent, resolved?: ResolvedSpan): string {
  const mail = event.source === 'mail';
  const from = mail ? event.labels?.from : undefined;
  const mark = resolved === undefined ? eventHead(event) : headLine(RESOLVED_EMOJI, 'RESOLVED', event.source);
  const head = [mark, titleLine(event.title), ...(from === undefined ? [] : [`From ${escapeHtml(clip(from, LINE_CAP))}`])];
  const facts = event.body === undefined || event.body.trim() === '' ? [] : factLines(event.body);
  const footer = [...labelLines(event), linkLine(event.source, event.link), keyLine(event.key)].filter((l): l is string => l !== undefined);
  const lasted = resolved === undefined ? '' : durationText(resolved.at.getTime() - resolved.since.getTime());
  const end = resolved === undefined ? [] : [`<i>Was ${event.severity}, resolved ${clockText(resolved.at)} UTC after ${lasted}.</i>`];
  return compose(head, facts, [footer, end], mail);
}

/** The reply to a resolved alert: the head with the title of the recovery, then how long the fault lasted. */
export function resolvedReply(event: StatusEvent, span: ResolvedSpan): string {
  const lasted = `Down for ${durationText(span.at.getTime() - span.since.getTime())}, ${spanText(span.since, span.at)}.`;
  return cutMessage(sections([headLine(RESOLVED_EMOJI, 'RESOLVED', event.source), titleLine(event.title)], [lasted]));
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

/** The groups of a fold message, the most severe first. */
const FOLD_ORDER = ['CRITICAL', 'WARNING', 'INFO', 'RESOLVED'] as const;
const FOLD_EMOJI: Readonly<Record<(typeof FOLD_ORDER)[number], string>> = {
  CRITICAL: SEVERITY_EMOJI.critical,
  WARNING: SEVERITY_EMOJI.warning,
  INFO: SEVERITY_EMOJI.info,
  RESOLVED: RESOLVED_EMOJI,
};

/** One line of a fold message: the hashtag and the title. */
function foldLine(event: StatusEvent): string {
  return `${hashtag(event.source)} ${escapeHtml(clip(event.title, 200))}`;
}

/** One message for the events past `FOLD_AFTER`: the head `N more events` with the worst emoji, then one group per severity. */
export function foldMessage(events: readonly StatusEvent[]): string {
  const groups = FOLD_ORDER.map((mark) => ({ mark, lines: events.filter((e) => markOf(e) === mark).map(foldLine) })).filter((g) => g.lines.length > 0);
  const emoji = groups[0] === undefined ? RESOLVED_EMOJI : FOLD_EMOJI[groups[0].mark];
  return cutMessage(sections([`${emoji} <b>${events.length} more events</b>`], ...groups.map((g) => [`<b>${g.mark}</b>`, ...g.lines])));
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

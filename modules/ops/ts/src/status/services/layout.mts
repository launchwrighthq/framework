// The parts that every Telegram message of the status app and of its Worker shares. A message has
// sections apart by one empty line: the head (the severity emoji, the hashtag and the bold title),
// the body, and the footer (the labels, the named link and the mute key). The severity emoji is the
// only emoji of a message.
import { escapeHtml } from '@launchwrighthq/kernel';
import type { Severity, StatusEvent } from './event.mts';

export const SEVERITY_EMOJI: Readonly<Record<Severity, string>> = { critical: '🔴', warning: '🟠', info: '🔵' };
export const RESOLVED_EMOJI = '✅';

/** The hashtag of each built-in source. A project source is its own name. */
const SOURCE_TAGS: Readonly<Record<string, string>> = { probe: 'billing', uptime: 'uptime', alertmanager: 'alerts', mail: 'mail', app: 'app' };

/** The labels that the head line or the title shows already. */
const HIDDEN_LABELS = new Set(['alertname', 'alertgroup', 'severity', 'target', 'probe']);
/** A mail shows its sender on a `From` line, and its inbox is the relay address. */
const HIDDEN_MAIL_LABELS = new Set(['from', 'to']);

/** Plain characters of one line before escaping. */
export const LINE_CAP = 500;
/** A longer link is left out: a cut URL does not open. */
const LINK_CAP = 1000;

export const clip = (text: string, cap: number): string => (text.length > cap ? `${text.slice(0, cap - 3)}...` : text);

/** `#billing` for a probe, `#uptime`, `#alerts`, `#mail`, `#app`, else `#<source>` with `[a-z0-9_]` only. */
export function hashtag(source: string): string {
  return `#${SOURCE_TAGS[source] ?? source.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
}

/** The head line: the emoji, the mark in bold, then the hashtag. */
export function headLine(emoji: string, mark: string, source: string): string {
  return `${emoji} <b>${escapeHtml(mark)}</b>  ${hashtag(source)}`;
}

/** The emoji of an event: its severity, or the check mark when it is resolved. */
export function emojiOf(event: Pick<StatusEvent, 'severity' | 'state'>): string {
  return event.state === 'resolved' ? RESOLVED_EMOJI : SEVERITY_EMOJI[event.severity];
}

/** The bold title line. */
export function titleLine(title: string): string {
  return `<b>${escapeHtml(clip(title, 200))}</b>`;
}

/** The most label lines of one message. */
const LABEL_LINES = 8;

/** One `key: value` line per label in key order, without the labels that the message shows already. */
export function labelLines(event: Pick<StatusEvent, 'source' | 'labels'>): string[] {
  const hidden = (k: string): boolean => HIDDEN_LABELS.has(k) || (event.source === 'mail' && HIDDEN_MAIL_LABELS.has(k));
  const shown = Object.entries(event.labels ?? {})
    .filter(([k]) => !hidden(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const lines = shown.slice(0, LABEL_LINES).map(([k, v]) => escapeHtml(clip(`${k}: ${v}`, LINE_CAP)));
  return shown.length > LABEL_LINES ? [...lines, `and ${shown.length - LABEL_LINES} more labels`] : lines;
}

/** The text of a link: the host and path of an uptime target, a fixed name for the others. */
export function linkName(source: string, url: URL): string {
  if (source === 'uptime') return `${url.host}${url.pathname === '/' ? '' : url.pathname}`;
  if (source !== 'alertmanager') return 'Open link';
  if (/\/select\/(logsql|vmui)\b/.test(url.pathname)) return 'Open the log query';
  return url.pathname.includes('/vmalert/') ? 'Open in vmalert' : 'Open the alert rule';
}

/** The named link. An http(s) URL only, never shown bare. */
export function linkLine(source: string, link: string | undefined): string | undefined {
  if (link === undefined || link.length > LINK_CAP || !URL.canParse(link)) return undefined;
  const url = new URL(link);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  return `<a href="${escapeHtml(link)}">${escapeHtml(clip(linkName(source, url), 200))}</a>`;
}

/** The mute key in `<code>`, so a tap copies it for `/mute`. */
export function keyLine(key: string): string {
  return `Mute key: <code>${escapeHtml(key)}</code>`;
}

/** The sections of a message, one empty line apart. An empty section is left out. */
export function sections(...parts: ReadonlyArray<readonly string[]>): string {
  return parts
    .filter((p) => p.length > 0)
    .map((p) => p.join('\n'))
    .join('\n\n');
}

/** `under 1 min`, `6 min`, `2 h 5 min`, or `3 d 4 h`. */
export function durationText(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return 'under 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
  return h % 24 === 0 ? `${Math.floor(h / 24)} d` : `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** `HH:MM` in UTC. */
export const clockText = (at: Date): string => at.toISOString().slice(11, 16);

/** `14:41 to 14:47 UTC`, with the dates when the span crosses a UTC day. */
export function spanText(from: Date, to: Date): string {
  const sameDay = from.toISOString().slice(0, 10) === to.toISOString().slice(0, 10);
  const at = (d: Date): string => (sameDay ? clockText(d) : `${d.toISOString().slice(0, 10)} ${clockText(d)}`);
  return `${at(from)} to ${at(to)} UTC`;
}

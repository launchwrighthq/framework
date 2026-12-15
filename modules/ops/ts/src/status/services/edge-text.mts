// The HTML texts that the status Worker sends itself, in the layout of the status app messages:
// the watch alert and recovery of the status app, and a mail that the app did not take.
import { escapeHtml } from '@launchwrighthq/kernel';
import { clip, EDGE_EMOJI, headLine, RESOLVED_EMOJI, titleLine } from './layout.mts';
import type { MailPost } from './wire.mts';

/** Telegram refuses a message text over 4 096 characters. */
const TELEGRAM_LIMIT = 4096;
/** The source of the watch messages, shown as `#statusapp`. */
const WATCH_SOURCE = 'statusapp';
const SENT_BY = '<i>Sent by the edge Worker.</i>';

/** The alert of the watch: the status app has not answered for `minutes` minutes. */
export function watchDownText(host: string, minutes: number): string {
  return [
    headLine(EDGE_EMOJI, 'CRITICAL', WATCH_SOURCE),
    titleLine('The status app is down'),
    escapeHtml(`No answer from ${host} on GET /health for ${minutes} min`),
    SENT_BY,
  ].join('\n');
}

/** The recovery of the watch: the status app answers again after `minutes` minutes. */
export function watchUpText(host: string, minutes: number): string {
  return [
    headLine(RESOLVED_EMOJI, 'RESOLVED', WATCH_SOURCE),
    titleLine('The status app is up'),
    escapeHtml(`${host} answers GET /health again, down for ${minutes} min`),
    SENT_BY,
  ].join('\n');
}

/** The escaped text of the longest start of `text` whose escaped form has `budget` characters at most. */
function escapeWithin(text: string, budget: number): string {
  const full = escapeHtml(text);
  if (full.length <= budget) return full;
  let out = '';
  for (const ch of text) {
    const next = escapeHtml(ch);
    if (out.length + next.length + 3 > budget) break;
    out += next;
  }
  return `${out}...`;
}

/** A mail that the status app did not take: the subject in bold, the sender, the body in an expandable quote. */
export function mailChatText(post: MailPost): string {
  const top = [
    headLine(EDGE_EMOJI, 'WARNING', 'mail'),
    titleLine(post.subject === '' ? '(no subject)' : post.subject),
    `From ${escapeHtml(clip(post.from, 300))}`,
  ];
  const tail = '<i>Sent by the edge Worker: the status app did not take this mail.</i>';
  if (post.text.trim() === '') return [...top, tail].join('\n');
  const open = '<blockquote expandable>';
  const close = '</blockquote>';
  const budget = TELEGRAM_LIMIT - [...top, tail].join('\n').length - open.length - close.length - 2;
  return [...top, `${open}${escapeWithin(post.text.trim(), budget)}${close}`, tail].join('\n');
}

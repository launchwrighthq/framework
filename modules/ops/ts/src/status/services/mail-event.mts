// An alert mail as a status event. The push of the status Worker and the pull of an inbox give
// the same event, so the router stores a mail once by its `Message-ID`.
import type { StatusEvent } from './event.mts';
import type { MailPost } from './wire.mts';

/** The longest subject part of a mail key. */
const SLUG_MAX = 80;

/**
 * The subject part of a mail key: lower case, without `Re:` or `Fwd:`, without the alert count of
 * an Alertmanager subject such as `[FIRING:3]`, and each run of other characters as one `-`.
 */
export function subjectSlug(subject: string): string {
  const slug = subject
    .toLowerCase()
    .replace(/^(?:\s*(?:re|fwd?|aw|wg)\s*:\s*)+/, '')
    .replace(/\[(firing|resolved):\d+\]/g, '$1')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
  return slug === '' ? 'no-subject' : slug;
}

/** The domain of a sender address in lower case, or `unknown`. */
export function senderDomain(from: string): string {
  const at = from.lastIndexOf('@');
  const domain = at < 0 ? '' : from.slice(at + 1).trim().toLowerCase().replace(/>$/, '');
  return /^[a-z0-9.-]+$/.test(domain) ? domain : 'unknown';
}

/**
 * The event of one alert mail: key `mail.<sender domain>.<subject slug>`, title the subject, body
 * the text. The router applies the mail rules; a mail that no rule matches is `warning`.
 */
export function mailEvent(post: Pick<MailPost, 'from' | 'to' | 'subject' | 'text' | 'messageId'>): StatusEvent {
  const subject = post.subject.trim();
  const text = post.text.trim();
  return {
    source: 'mail',
    key: `mail.${senderDomain(post.from)}.${subjectSlug(subject)}`,
    severity: 'warning',
    state: 'firing',
    title: subject === '' ? '(no subject)' : subject,
    ...(text === '' ? {} : { body: text }),
    labels: { from: post.from, ...(post.to === '' ? {} : { to: post.to }) },
    mail: { from: post.from, subject: post.subject, messageId: post.messageId },
  };
}

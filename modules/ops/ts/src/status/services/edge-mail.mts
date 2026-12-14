// The mail part of the status Worker: Email Routing gives the raw alert mail, the Worker posts it
// to the status app, else straight to the home chat, else rejects it.
import type { EmailMessage } from '@launchwrighthq/edge/app';
import { type Clock, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import type { ProviderFetch } from '@launchwrighthq/kernel/fetch';
import PostalMime from 'postal-mime';
import { cutText, postSigned } from './edge-http.mts';
import { htmlToText } from './edge-mail-text.mts';
import { MAIL_PATH, type MailPost } from './wire.mts';

const SUBJECT_MAX = 300;
const TEXT_MAX = 1500;
/** The SMTP reason when the app and Telegram both fail. Email Routing bounces the mail for good, so it promises no retry. */
const MAIL_REJECT_REASON = 'This alert did not reach the status app or Telegram. The alert relay did not keep it.';

/** The ISO time of a `Date` header, or of `fallback` when it has none or it does not parse. */
function isoDate(value: string | undefined, fallback: number): string {
  const ms = value === undefined ? Number.NaN : Date.parse(value);
  return new Date(Number.isNaN(ms) ? fallback : ms).toISOString();
}

/** The mail as the status app takes it: HTML-only mail becomes text with each link kept. */
export async function mailPost(message: EmailMessage, clock: Clock): Promise<MailPost> {
  const mail = await PostalMime.parse(message.raw);
  const from = mail.from?.address !== undefined && mail.from.address !== '' ? mail.from.address : message.from;
  const body = mail.text !== undefined && mail.text.trim() !== '' ? mail.text.trim() : htmlToText(mail.html ?? '');
  return {
    from,
    to: message.to,
    subject: cutText((mail.subject ?? '').trim(), SUBJECT_MAX),
    text: cutText(body, TEXT_MAX),
    date: isoDate(mail.date, clock.now()),
    messageId: mail.messageId !== undefined && mail.messageId.trim() !== '' ? mail.messageId.trim() : `edge-${crypto.randomUUID()}`,
  };
}

/** The chat text of a mail that the status app did not take. */
export function mailChatText(post: MailPost): string {
  return [`WARNING mail`, post.subject === '' ? '(no subject)' : post.subject, `From: ${post.from}`, '', post.text].join('\n');
}

export interface MailRun {
  fetch: ProviderFetch;
  clock: Clock;
  appUrl: string;
  secret: string;
  send(text: string): Promise<void>;
  log: Logger;
}

/** Where the mail went: the status app, the home chat, or back to the sender. */
export type MailOutcome = 'app' | 'chat' | 'rejected';

async function toApp(run: MailRun, post: MailPost): Promise<boolean> {
  try {
    const status = await postSigned({ fetch: run.fetch, clock: run.clock, url: `${run.appUrl}${MAIL_PATH}`, body: JSON.stringify(post), secret: run.secret });
    if (status >= 200 && status < 300) return true;
    run.log.warn('ops.status.edge.mail.app', { status });
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    run.log.warn('ops.status.edge.mail.app', { code: err.code });
  }
  return false;
}

/**
 * Posts the mail to the status app. Without a 2xx answer it sends the mail straight to the home
 * chat as a warning. When that fails too, it rejects the mail with `setReject`.
 */
export async function relayMail(message: EmailMessage, run: MailRun): Promise<MailOutcome> {
  const post = await mailPost(message, run.clock);
  if (await toApp(run, post)) return 'app';
  try {
    await run.send(mailChatText(post));
    return 'chat';
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    run.log.error('ops.status.edge.mail.chat', { code: err.code });
  }
  message.setReject(MAIL_REJECT_REASON);
  return 'rejected';
}

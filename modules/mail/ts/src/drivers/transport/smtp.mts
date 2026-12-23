import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { createTransport } from 'nodemailer';
import { bareMessageId, formatAddress, normalizeMessage } from '../../services/message.mts';
import { type MailMessage, type MailTransport, type SendResult, TRANSPORT_SPEC_VERSION } from './contract.mts';

/** Config of the `smtp` transport (nodemailer). */
export const smtpConfig = z
  .strictObject({
    host: z.string().min(1),
    port: z.number().int().min(1).max(65535).default(587),
    /**
     * `tls`: TLS from the first byte (port 465). `starttls`: plain, then STARTTLS, which must
     * succeed. `none`: no TLS, for a local catcher such as Mailpit only.
     * Left out: `tls` on port 465, else `starttls`.
     */
    security: z.enum(['tls', 'starttls', 'none']).optional(),
    user: z.string().min(1).optional(),
    pass: z.string().min(1).optional(),
    from: z.string().min(3).optional(),
    timeoutMs: z.number().int().positive().default(15_000),
  })
  .refine((c) => (c.user === undefined) === (c.pass === undefined), { message: 'user and pass go together', path: ['pass'] });
export type SmtpConfig = z.infer<typeof smtpConfig>;

/** The part of a nodemailer transporter that this driver uses. Tests can pass their own. */
export interface SmtpSender {
  sendMail(mail: Record<string, unknown>): Promise<{ messageId?: string; accepted?: unknown[]; rejected?: unknown[] }>;
}

/** The parts of a nodemailer error that this driver reads. */
interface SmtpFailure {
  responseCode?: unknown;
  command?: unknown;
  response?: unknown;
  /** One error per refused recipient, when the server refused all of them at `RCPT TO`. */
  rejectedErrors?: SmtpFailure[];
}

/**
 * A 5xx answer with an enhanced status code (RFC 3463) of the address class 5.1 or the mailbox class
 * 5.2. Not among them: 5.1.7 and 5.1.8 refuse the sender, and 5.2.3 refuses the size of the message.
 * An answer without a code is no proof, because a refused relay and a blocklist can look the same.
 */
const REFUSED_MAILBOX = /^5\d\d[ -]5\.(?:1\.(?![78]\b)|2\.(?!3\b))\d/;

/** True when the server refused each recipient at `RCPT TO` because of its mailbox. */
function refusedRecipient(failure: SmtpFailure): boolean {
  if (failure.command !== 'RCPT TO') return false;
  return (failure.rejectedErrors ?? [failure]).every((e) => typeof e.response === 'string' && REFUSED_MAILBOX.test(e.response));
}

/**
 * SMTP through nodemailer. `providerOptions.smtp` merges into the nodemailer message, for example
 * `{ priority: 'high' }`. The message id is the `Message-ID` header without angle brackets.
 */
export class SmtpTransport extends BaseDriver implements MailTransport {
  readonly config: SmtpConfig;
  private readonly sender: SmtpSender;

  constructor(cfg: Record<string, unknown>, deps: { sender?: SmtpSender } = {}) {
    super('smtp', TRANSPORT_SPEC_VERSION, ['attachments', 'headers']);
    this.config = smtpConfig.parse(cfg);
    const security = this.config.security ?? (this.config.port === 465 ? 'tls' : 'starttls');
    this.sender =
      deps.sender ??
      createTransport({
        host: this.config.host,
        port: this.config.port,
        secure: security === 'tls',
        requireTLS: security === 'starttls',
        ignoreTLS: security === 'none',
        ...(this.config.user !== undefined ? { auth: { user: this.config.user, pass: this.config.pass } } : {}),
        connectionTimeout: this.config.timeoutMs,
        greetingTimeout: this.config.timeoutMs,
        socketTimeout: this.config.timeoutMs,
      });
  }

  async send(message: MailMessage): Promise<SendResult> {
    const m = normalizeMessage(message, this, this.config.from);
    const mail: Record<string, unknown> = {
      from: formatAddress(m.from),
      to: m.to.map(formatAddress),
      subject: m.subject,
      ...(m.cc.length > 0 ? { cc: m.cc.map(formatAddress) } : {}),
      ...(m.bcc.length > 0 ? { bcc: m.bcc.map(formatAddress) } : {}),
      ...(m.replyTo ? { replyTo: formatAddress(m.replyTo) } : {}),
      ...(m.html !== undefined ? { html: m.html } : {}),
      ...(m.text !== undefined ? { text: m.text } : {}),
      ...(Object.keys(m.headers).length > 0 ? { headers: m.headers } : {}),
      ...(m.attachments.length > 0
        ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content), contentType: a.contentType })) }
        : {}),
      ...m.providerOptions.smtp,
    };
    let info: Awaited<ReturnType<SmtpSender['sendMail']>>;
    try {
      info = await this.sender.sendMail(mail);
    } catch (cause) {
      const failure = cause as SmtpFailure;
      const responseCode = failure.responseCode;
      const status = typeof responseCode === 'number' ? responseCode : 0;
      const code = status === 0 ? 'mail.transport.unreachable' : 'mail.transport.rejected';
      throw new LaunchwrightError(code, `smtp ${this.config.host}:${this.config.port}: ${status === 0 ? 'no answer' : `SMTP ${status}`}`, {
        cause,
        context: { driver: this.name, status, retryable: status === 0 || (status >= 400 && status < 500), ...(refusedRecipient(failure) ? { reason: 'recipient' } : {}) },
      });
    }
    if (typeof info.messageId !== 'string' || info.messageId === '') {
      throw new LaunchwrightError('mail.transport.rejected', 'smtp: the server took the message but nodemailer gave no Message-ID', {
        context: { driver: this.name, retryable: false },
      });
    }
    return { messageId: bareMessageId(info.messageId), driver: this.name };
  }
}

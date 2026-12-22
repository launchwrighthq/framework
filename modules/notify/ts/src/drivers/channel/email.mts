import { BaseDriver, escapeHtml, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { MailManager, MailMessage, TemplateMessage, TemplateVars } from '@launchwrighthq/mail';
import { badAddress } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult, refuseMedia } from './contract.mts';

/** Config of the `email` channel. */
const SUBJECT_MAX = 120;

export const emailChannelConfig = z.strictObject({
  /** The `mail` transport. Default: the default transport of config section `mail`. */
  transport: z.string().min(1).optional(),
  /** The From address. Default: the `from` of the transport or of section `mail`. */
  from: z.string().min(3).optional(),
  /** The theme of a template message. Default: `mail.templates.theme`. */
  theme: z.string().min(1).optional(),
  /** The longest subject. A longer first line is cut and ends with an ellipsis. */
  subjectMax: z.number().int().min(2).default(SUBJECT_MAX),
});
export type EmailChannelConfig = z.infer<typeof emailChannelConfig>;

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
/**
 * Sends through the `mail` module. A message with `template` renders that mail template in the
 * recipient locale, with the template vars. Another message goes as `title` (the subject), `text`
 * and `html`. `action` adds a link to both parts. The delivery id is the idempotency key when
 * the transport has capability `idempotency`.
 *
 * Mail errors map to results: `context.retryable` (no answer, 429, 5xx) gives a retry, every
 * other mail error is permanent.
 */
export class EmailChannel extends BaseDriver implements Channel {
  readonly config: EmailChannelConfig;

  constructor(
    cfg: Record<string, unknown>,
    private readonly mail: () => MailManager,
  ) {
    super('email', CHANNEL_SPEC_VERSION, ['html', 'action']);
    this.config = emailChannelConfig.parse(cfg);
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    if (!EMAIL.test(recipient.address)) badAddress(this.name, 'an email address');
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    const mail = this.mail();
    const transport = mail.driver(this.config.transport);
    const common = {
      to: recipient.address,
      ...(this.config.from ? { from: this.config.from } : {}),
      ...(transport.supports('idempotency') ? { idempotencyKey: `notify-${message.id}` } : {}),
      ...(message.providerOptions ? { providerOptions: message.providerOptions } : {}),
      ...(message.unsubscribeUrl !== undefined ? { unsubscribe: { url: message.unsubscribeUrl } } : {}),
    };
    const out: MailMessage | TemplateMessage = message.template
      ? {
          ...common,
          template: message.template.id,
          locale: recipient.locale,
          vars: (message.template.vars ?? {}) as TemplateVars,
          ...(this.config.theme ? { theme: this.config.theme } : {}),
          ...(recipient.tenantId ? { tenantId: recipient.tenantId } : {}),
        }
      : { ...common, ...partsOf(message, this.config.subjectMax) };
    try {
      const sent = await mail.send(out, this.config.transport);
      return { ok: true, id: sent.messageId };
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw new LaunchwrightError('notify.email.send', 'The mail module threw an unknown error.', { cause: err });
      const status = typeof err.context.status === 'number' ? ` HTTP ${err.context.status}` : '';
      if (err.context.retryable === true) return { retry: null, reason: `${err.code}${status}` };
      return { permanent: `${err.code}${status}` };
    }
  }
}

function partsOf(m: ChannelMessage, subjectMax: number): Pick<MailMessage, 'subject' | 'text' | 'html'> {
  const subject = subjectOf(m, subjectMax);
  const text = m.action ? `${m.text}\n\n${m.action.label}: ${m.action.url}` : m.text;
  const link = m.action ? `<p><a href="${escapeHtml(m.action.url)}">${escapeHtml(m.action.label)}</a></p>` : '';
  const html = m.html !== undefined ? `${m.html}${link}` : m.action ? `<p>${escapeHtml(m.text).replaceAll('\n', '<br>')}</p>${link}` : undefined;
  return { subject, text, ...(html !== undefined ? { html } : {}) };
}

/** The title, or the first line of the text, cut to 120 characters. */
function subjectOf(m: ChannelMessage, max: number): string {
  const line = (m.title ?? m.text.split('\n')[0] ?? '').trim();
  const subject = line === '' ? m.type : line;
  return subject.length > max ? `${subject.slice(0, max - 1)}…` : subject;
}

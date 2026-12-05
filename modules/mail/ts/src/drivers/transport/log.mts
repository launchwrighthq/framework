import { randomUUID } from 'node:crypto';
import { BaseDriver, type Logger, z } from '@launchwrighthq/kernel';
import { formatAddress, normalizeMessage } from '../../services/message.mts';
import { type MailMessage, type MailTransport, type SendResult, TRANSPORT_SPEC_VERSION, TRANSPORT_CAPABILITIES } from './contract.mts';

/** Config of the `log` transport. */
export const logTransportConfig = z.strictObject({
  from: z.string().min(3).optional(),
  /** Also log the text part (not the HTML). Off by default, because a body can hold a sign-in link. */
  body: z.boolean().default(false),
});
export type LogTransportConfig = z.infer<typeof logTransportConfig>;

/**
 * Sends nothing. Writes one `mail.sent` log line per message: recipients, subject, size.
 * A repeated `idempotencyKey` gives the first id and writes no line, as a provider would.
 */
export class LogTransport extends BaseDriver implements MailTransport {
  readonly config: LogTransportConfig;
  private readonly keys = new Map<string, string>();

  constructor(
    cfg: Record<string, unknown>,
    private readonly logger: Pick<Logger, 'info'>,
  ) {
    super('log', TRANSPORT_SPEC_VERSION, [...TRANSPORT_CAPABILITIES]);
    this.config = logTransportConfig.parse(cfg);
  }

  async send(message: MailMessage): Promise<SendResult> {
    const m = normalizeMessage(message, this, this.config.from);
    const repeat = m.idempotencyKey !== undefined ? this.keys.get(m.idempotencyKey) : undefined;
    if (repeat) return { messageId: repeat, driver: this.name };
    const messageId = `log-${randomUUID()}`;
    if (m.idempotencyKey !== undefined) this.keys.set(m.idempotencyKey, messageId);
    this.logger.info('mail.sent', {
      driver: this.name,
      messageId,
      from: formatAddress(m.from),
      to: m.to.map((a) => a.email),
      cc: m.cc.length,
      bcc: m.bcc.length,
      subject: m.subject,
      htmlBytes: m.html?.length ?? 0,
      textBytes: m.text?.length ?? 0,
      attachments: m.attachments.map((a) => a.filename),
      tags: m.tags,
      ...(this.config.body && m.text !== undefined ? { text: m.text } : {}),
    });
    return { messageId, driver: this.name };
  }
}

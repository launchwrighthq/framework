import { BaseDriver, type Logger, z } from '@launchwrighthq/kernel';
import { CHANNEL_CAPABILITIES, CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult } from './contract.mts';

/** Config of the `log` channel. */
export const logChannelConfig = z.strictObject({
  /** Put the text into the log line. Off by default: a message can hold personal data. */
  body: z.boolean().default(false),
});

/**
 * Sends nothing. Writes one `notify.sent` line per message with the type, the delivery id and the
 * user id. The address never goes into the line. The text goes in only with `body: true`.
 */
export class LogChannel extends BaseDriver implements Channel {
  private readonly body: boolean;
  private count = 0;

  constructor(
    cfg: Record<string, unknown>,
    private readonly log: Pick<Logger, 'info'>,
  ) {
    super('log', CHANNEL_SPEC_VERSION, CHANNEL_CAPABILITIES.filter((c) => c !== 'receipts'));
    this.body = logChannelConfig.parse(cfg).body;
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    this.count += 1;
    this.log.info('notify.sent', {
      driver: this.name,
      type: message.type,
      delivery: message.id,
      userId: recipient.userId,
      locale: recipient.locale,
      ...(this.body ? { title: message.title, text: message.text } : {}),
    });
    return { ok: true, id: `log-${this.count}` };
  }
}

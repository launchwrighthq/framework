import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { normalizeMessage } from '../../services/message.mts';
import {
  type MailMessage,
  type MailTransport,
  type NormalizedMessage,
  type SendResult,
  TRANSPORT_CAPABILITIES,
  TRANSPORT_SPEC_VERSION,
} from './contract.mts';

/** Config of the `fake` transport. */
export const fakeTransportConfig = z.strictObject({
  from: z.string().min(3).optional(),
  /** The addresses that a send refuses with `mail.transport.rejected` and `context.reason: 'recipient'`. */
  refuse: z.array(z.string().min(3)).default([]),
  /** The capabilities to claim. Default: all of them. */
  capabilities: z.array(z.enum(TRANSPORT_CAPABILITIES as [string, ...string[]])).optional(),
});

/** One message that the fake transport took. */
export interface FakeSent {
  messageId: string;
  message: NormalizedMessage;
}

/**
 * Keeps every message in memory, in `sent`. A repeat of an `idempotencyKey` gives the first id
 * and keeps nothing new. `failNext(error)` makes the next send throw that error.
 */
export class FakeTransport extends BaseDriver implements MailTransport {
  readonly sent: FakeSent[] = [];
  private readonly from: string | undefined;
  private readonly refused: ReadonlySet<string>;
  private readonly keys = new Map<string, string>();
  private failure: Error | undefined;

  constructor(cfg: Record<string, unknown> = {}) {
    const config = fakeTransportConfig.parse(cfg);
    super('fake', TRANSPORT_SPEC_VERSION, config.capabilities ?? [...TRANSPORT_CAPABILITIES]);
    this.from = config.from;
    this.refused = new Set(config.refuse.map((email) => email.toLowerCase()));
  }

  async send(message: MailMessage): Promise<SendResult> {
    const m = normalizeMessage(message, this, this.from);
    if (this.failure) {
      const error = this.failure;
      this.failure = undefined;
      throw error;
    }
    if ([...m.to, ...m.cc, ...m.bcc].some((a) => this.refused.has(a.email.toLowerCase()))) {
      throw new LaunchwrightError('mail.transport.rejected', 'fake: a recipient is refused', { context: { driver: this.name, status: 550, reason: 'recipient', retryable: false } });
    }
    if (m.idempotencyKey !== undefined) {
      const first = this.keys.get(m.idempotencyKey);
      if (first) return { messageId: first, driver: this.name };
    }
    const messageId = `fake-${this.sent.length + 1}`;
    this.sent.push({ messageId, message: m });
    if (m.idempotencyKey !== undefined) this.keys.set(m.idempotencyKey, messageId);
    return { messageId, driver: this.name };
  }

  /** The last message, or throws when none was sent. */
  last(): FakeSent {
    const last = this.sent.at(-1);
    if (!last) throw new LaunchwrightError('mail.fake.empty', 'The fake transport has sent nothing.');
    return last;
  }

  /** The next send throws this error, after the message checks. */
  failNext(error: Error): void {
    this.failure = error;
  }

  clear(): void {
    this.sent.length = 0;
    this.keys.clear();
  }
}

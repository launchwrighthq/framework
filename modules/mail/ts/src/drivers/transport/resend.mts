import { BaseDriver, z } from '@launchwrighthq/kernel';
import { badShape, type Fetch, request } from '../../services/http.mts';
import { base64, formatAddress, normalizeMessage } from '../../services/message.mts';
import { type MailMessage, type MailTransport, type SendResult, TRANSPORT_SPEC_VERSION } from './contract.mts';

/** Config of the `resend` transport (Resend `POST /emails`). */
export const resendConfig = z.strictObject({
  /** The API key, `re_...`. It goes only into the bearer header. */
  apiKey: z.string().min(1),
  endpoint: z.url().default('https://api.resend.com'),
  from: z.string().min(3).optional(),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type ResendConfig = z.infer<typeof resendConfig>;

/** The text of the 422 answer for a `to` value that is not an address. */
const REFUSED_RECIPIENT = /^Invalid `to` field/i;

/**
 * Resend over `POST /emails` with a JSON body. `idempotencyKey` goes into the `Idempotency-Key`
 * header. `providerOptions.resend` merges into the body, for example `{ scheduled_at: '...' }`.
 */
export class ResendTransport extends BaseDriver implements MailTransport {
  readonly config: ResendConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('resend', TRANSPORT_SPEC_VERSION, ['attachments', 'headers', 'tags', 'idempotency']);
    this.config = resendConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  async send(message: MailMessage): Promise<SendResult> {
    const m = normalizeMessage(message, this, this.config.from);
    const body: Record<string, unknown> = {
      from: formatAddress(m.from),
      to: m.to.map(formatAddress),
      subject: m.subject,
      ...(m.cc.length > 0 ? { cc: m.cc.map(formatAddress) } : {}),
      ...(m.bcc.length > 0 ? { bcc: m.bcc.map(formatAddress) } : {}),
      ...(m.replyTo ? { reply_to: [formatAddress(m.replyTo)] } : {}),
      ...(m.html !== undefined ? { html: m.html } : {}),
      ...(m.text !== undefined ? { text: m.text } : {}),
      ...(Object.keys(m.headers).length > 0 ? { headers: m.headers } : {}),
      ...(m.attachments.length > 0
        ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: base64(a.content), content_type: a.contentType })) }
        : {}),
      ...(Object.keys(m.tags).length > 0 ? { tags: Object.entries(m.tags).map(([name, value]) => ({ name, value })) } : {}),
      ...m.providerOptions.resend,
    };
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.config.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (m.idempotencyKey !== undefined) headers['idempotency-key'] = m.idempotencyKey;
    const { json } = await request(this.fetch, {
      driver: this.name,
      area: 'mail.transport',
      method: 'POST',
      url: `${this.config.endpoint.replace(/\/+$/, '')}/emails`,
      headers,
      body: JSON.stringify(body),
      timeoutMs: this.config.timeoutMs,
      refusedRecipient: REFUSED_RECIPIENT,
    });
    const id = (json as { id?: unknown } | undefined)?.id;
    if (typeof id !== 'string' || id === '') badShape('mail.transport', this.name, 'the send answer');
    return { messageId: id, driver: this.name };
  }
}

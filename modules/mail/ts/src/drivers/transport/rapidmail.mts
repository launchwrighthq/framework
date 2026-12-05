import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { badShape, type Fetch, request } from '../../services/http.mts';
import { base64, formatAddress, normalizeMessage } from '../../services/message.mts';
import { type MailMessage, type MailTransport, type SendResult, TRANSPORT_SPEC_VERSION } from './contract.mts';

/** The rapidmail.work API. This is not rapidmail.de, the newsletter service of rapidmail GmbH. */
export const RAPIDMAIL_API = 'https://api.rapidmail.work';

/** Config of the `rapidmail` transport (rapidmail.work `POST /v1/emails`). */
export const rapidmailTransportConfig = z.strictObject({
  /** An API key with the scope `emails:send`, `rm_live_...`. It goes only into the bearer header. */
  apiKey: z.string().min(1),
  endpoint: z.url().default(RAPIDMAIL_API),
  from: z.string().min(3).optional(),
  timeoutMs: z.number().int().positive().default(15_000),
  /**
   * How long to wait for proof that the email left: an `email.queued`, `email.sent` or
   * `email.delivered` event of `GET /v1/emails/:id`. 0 skips the check. rapidmail records a submit
   * timeout about 10 s after the POST, and a late `sent` event can follow 2 to 5 s later.
   */
  confirmMs: z.number().int().min(0).default(25_000),
  /** The wait between two status reads. */
  confirmPollMs: z.number().int().positive().default(2_500),
});
export type RapidmailTransportConfig = z.infer<typeof rapidmailTransportConfig>;

/**
 * rapidmail.work over `POST /v1/emails` with a JSON body. The answer `{ id: "em_..." }` is the
 * id that the `Rapidmail-Signature` webhook events carry in `email.id`. `idempotencyKey` goes
 * into the `Idempotency-Key` header: a repeat within 24 hours answers the first id and sends
 * nothing. `providerOptions.rapidmail` merges into the body, for example `{ scheduledAt: '...' }`.
 *
 * A 200 answer means only that the API took the email. So `send` reads `GET /v1/emails/:id` until
 * an event shows that the email left (`confirmMs`). An email that is still `failed` or `bounced`
 * at the end of the window throws `mail.transport.rejected` with code `submission_failed`, and one
 * with no such event (still `pending`) throws it with code `unconfirmed` and the `messageId`. When
 * the email cannot be read (no `emails:read` scope, an outage), the result trusts the 200 and
 * says so in `providerMetadata.confirmed`.
 */
export class RapidmailTransport extends BaseDriver implements MailTransport {
  readonly config: RapidmailTransportConfig;
  private readonly fetch: Fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch; sleep?: (ms: number) => Promise<void> } = {}) {
    super('rapidmail', TRANSPORT_SPEC_VERSION, ['attachments', 'headers', 'tags', 'idempotency']);
    this.config = rapidmailTransportConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
    this.sleep = deps.sleep ?? ((ms) => systemClock.sleep(ms));
  }

  async send(message: MailMessage): Promise<SendResult> {
    const m = normalizeMessage(message, this, this.config.from);
    const body: Record<string, unknown> = {
      from: formatAddress(m.from),
      to: m.to.map((a) => a.email),
      subject: m.subject,
      ...(m.cc.length > 0 ? { cc: m.cc.map((a) => a.email) } : {}),
      ...(m.bcc.length > 0 ? { bcc: m.bcc.map((a) => a.email) } : {}),
      ...(m.replyTo ? { replyTo: m.replyTo.email } : {}),
      ...(m.html !== undefined ? { html: m.html } : {}),
      ...(m.text !== undefined ? { text: m.text } : {}),
      ...(Object.keys(m.headers).length > 0 ? { headers: m.headers } : {}),
      ...(m.attachments.length > 0
        ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: base64(a.content), contentType: a.contentType })) }
        : {}),
      ...(Object.keys(m.tags).length > 0 ? { tags: Object.entries(m.tags).map(([name, value]) => ({ name, value })) } : {}),
      ...m.providerOptions.rapidmail,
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
      url: `${this.config.endpoint.replace(/\/+$/, '')}/v1/emails`,
      headers,
      body: JSON.stringify(body),
      timeoutMs: this.config.timeoutMs,
    });
    const id = (json as { id?: unknown } | undefined)?.id;
    if (typeof id !== 'string' || id === '') badShape('mail.transport', this.name, 'the send answer');
    if (this.config.confirmMs === 0) return { messageId: id, driver: this.name };
    const confirmed = await this.confirmLeft(id, headers.authorization!);
    return { messageId: id, driver: this.name, providerMetadata: { confirmed } };
  }

  /**
   * Reads the email until an event shows that it left. Gives `left`, or `unread` when the email
   * cannot be read. At the end of the window, it throws `submission_failed` when the email is
   * still `failed` or `bounced`, else `unconfirmed` with the `messageId`: an email that has not left is not
   * sent. Both are retryable.
   */
  private async confirmLeft(id: string, authorization: string): Promise<'left' | 'unread'> {
    const url = `${this.config.endpoint.replace(/\/+$/, '')}/v1/emails/${encodeURIComponent(id)}`;
    let failed = false;
    for (let waited = 0; waited <= this.config.confirmMs; waited += this.config.confirmPollMs) {
      if (waited > 0) await this.sleep(this.config.confirmPollMs);
      let email: EmailStatus | undefined;
      try {
        const answer = await request(this.fetch, {
          driver: this.name,
          area: 'mail.transport',
          method: 'GET',
          url,
          headers: { authorization, accept: 'application/json' },
          timeoutMs: this.config.timeoutMs,
        });
        email = answer.json as EmailStatus | undefined;
      } catch (err) {
        // A failed read proves nothing. A resend could reach the reader twice, so the 200 stands.
        if (err instanceof LaunchwrightError && err.code.startsWith('mail.transport.')) return 'unread';
        throw err;
      }
      const events = Array.isArray(email?.events) ? email.events : [];
      if (events.some((e) => LEFT.has(String(e?.type)))) return 'left';
      failed = email?.status === 'failed' || email?.status === 'bounced';
    }
    if (failed) {
      throw new LaunchwrightError('mail.transport.rejected', `rapidmail email ${id} failed and did not leave in ${this.config.confirmMs} ms`, {
        context: { driver: this.name, method: 'GET', path: '/v1/emails/:id', status: 502, code: 'submission_failed', retryable: true },
      });
    }
    throw new LaunchwrightError('mail.transport.rejected', `rapidmail email ${id} did not leave in ${this.config.confirmMs} ms`, {
      context: { driver: this.name, method: 'GET', path: '/v1/emails/:id', status: 504, code: 'unconfirmed', retryable: true, messageId: id },
    });
  }
}

/** The events that show that an email left rapidmail. */
const LEFT = new Set(['email.queued', 'email.sent', 'email.delivered']);

/** The fields of `GET /v1/emails/:id` that the confirm step reads. */
interface EmailStatus {
  status?: string;
  events?: Array<{ type?: unknown }>;
}

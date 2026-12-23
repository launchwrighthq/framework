import { BaseDriver, z } from '@launchwrighthq/kernel';
import { badShape, type Fetch, request } from '../../services/http.mts';
import { bareMessageId, formatAddress, normalizeMessage } from '../../services/message.mts';
import { type MailMessage, type MailTransport, type SendResult, TRANSPORT_SPEC_VERSION } from './contract.mts';

/** Config of the `mailgun` transport (Mailgun Messages API v3). */
export const mailgunConfig = z.strictObject({
  /** The private API key. It goes only into the basic auth header. */
  apiKey: z.string().min(1),
  /** The sending domain, for example `mg.example.com`. */
  domain: z.string().min(1),
  /** `us` (api.mailgun.net) or `eu` (api.eu.mailgun.net). */
  region: z.enum(['us', 'eu']).default('us'),
  /** Replaces the region host, for example for a proxy. */
  endpoint: z.url().optional(),
  from: z.string().min(3).optional(),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type MailgunConfig = z.infer<typeof mailgunConfig>;

/** The text of the 400 answer for a `to` value that is not an address. */
const REFUSED_RECIPIENT = /^'?to'? parameter is not a valid address/i;

/**
 * Mailgun over `POST /v3/<domain>/messages` with a multipart body and basic auth `api:<key>`.
 * Tags go as user variables `v:<name>`, so they come back in `event-data.user-variables`.
 * `providerOptions.mailgun` adds form fields, for example `{ 'o:tracking': 'no' }`.
 */
export class MailgunTransport extends BaseDriver implements MailTransport {
  readonly config: MailgunConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('mailgun', TRANSPORT_SPEC_VERSION, ['attachments', 'headers', 'tags']);
    this.config = mailgunConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  private get base(): string {
    return this.config.endpoint?.replace(/\/+$/, '') ?? (this.config.region === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net');
  }

  async send(message: MailMessage): Promise<SendResult> {
    const m = normalizeMessage(message, this, this.config.from);
    const form = new FormData();
    form.append('from', formatAddress(m.from));
    for (const a of m.to) form.append('to', formatAddress(a));
    for (const a of m.cc) form.append('cc', formatAddress(a));
    for (const a of m.bcc) form.append('bcc', formatAddress(a));
    form.append('subject', m.subject);
    if (m.text !== undefined) form.append('text', m.text);
    if (m.html !== undefined) form.append('html', m.html);
    if (m.replyTo) form.append('h:Reply-To', formatAddress(m.replyTo));
    for (const [name, value] of Object.entries(m.headers)) form.append(`h:${name}`, value);
    for (const [name, value] of Object.entries(m.tags)) form.append(`v:${name}`, value);
    for (const a of m.attachments) form.append('attachment', new Blob([a.content as Uint8Array<ArrayBuffer>], { type: a.contentType }), a.filename);
    for (const [name, value] of Object.entries(m.providerOptions.mailgun ?? {})) form.append(name, String(value));

    const auth = Buffer.from(`api:${this.config.apiKey}`).toString('base64');
    const { json } = await request(this.fetch, {
      driver: this.name,
      area: 'mail.transport',
      method: 'POST',
      url: `${this.base}/v3/${encodeURIComponent(this.config.domain)}/messages`,
      headers: { authorization: `Basic ${auth}`, accept: 'application/json' },
      body: form,
      timeoutMs: this.config.timeoutMs,
      refusedRecipient: REFUSED_RECIPIENT,
    });
    const id = (json as { id?: unknown } | undefined)?.id;
    if (typeof id !== 'string' || id === '') badShape('mail.transport', this.name, 'the send answer');
    return { messageId: bareMessageId(id), driver: this.name, providerMetadata: { id } };
  }
}

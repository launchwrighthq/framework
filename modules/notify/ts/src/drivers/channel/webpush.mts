import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import webpush from 'web-push';
import { type Answer, badAddress, byStatus, type Fetch, isAnswer, providerFetch, send } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult, refuseMedia } from './contract.mts';

const base64url = (bytes: number, what: string) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${what} is base64url without padding`)
    .refine((v) => Buffer.from(v, 'base64url').length === bytes, `${what} decodes to ${bytes} bytes`);

/** Config of the `webpush` channel (RFC 8030, encryption RFC 8291, VAPID RFC 8292). */
export const webPushChannelConfig = z.strictObject({
  vapid: z.strictObject({
    /** A `mailto:` or `https:` URL that the push service can contact. */
    subject: z.string().regex(/^(mailto:|https:\/\/)/, 'the VAPID subject is a mailto: or https: URL'),
    /** The public key, as `web-push generate-vapid-keys` gives it. */
    publicKey: base64url(65, 'the VAPID public key'),
    /** The private key. It never goes into a log. */
    privateKey: base64url(32, 'the VAPID private key'),
  }),
  /** How long the push service keeps a message for an offline device. */
  ttlSeconds: z.number().int().min(0).max(2_419_200).default(86_400),
  urgency: z.enum(['very-low', 'low', 'normal', 'high']).default('normal'),
  timeoutMs: z.number().int().positive().default(10_000),
});
export type WebPushChannelConfig = z.infer<typeof webPushChannelConfig>;

/** A browser push subscription, as `JSON.stringify(PushSubscription)` gives it. */
export const pushSubscription = z.object({
  endpoint: z.url().refine((u) => u.startsWith('https://'), 'the endpoint is https'),
  keys: z.object({ p256dh: base64url(65, 'p256dh'), auth: base64url(16, 'auth') }),
});
export type PushSubscriptionJson = z.infer<typeof pushSubscription>;

/** The `Topic` header (RFC 8030 section 5.4): 1 to 32 base64url characters. */
const pushTopic = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

/** `providerOptions.webpush.topic` of a message, or undefined. Throws `notify.webpush.topic` for a bad value. */
function topicOf(options: Record<string, unknown> | undefined): string | undefined {
  if (options?.topic === undefined) return undefined;
  const parsed = pushTopic.safeParse(options.topic);
  if (!parsed.success) {
    throw new LaunchwrightError('notify.webpush.topic', 'providerOptions.webpush.topic is 1 to 32 base64url characters.', { cause: parsed.error });
  }
  return parsed.data;
}

/**
 * Web Push through the `web-push` package: it encrypts the payload (`aes128gcm`) and signs the
 * VAPID header, and this driver sends the request with `fetch`. The address is the subscription
 * JSON. The payload is JSON `{ title, body, url, data, id, type }`, for the service worker to show.
 * `providerOptions.webpush` adds payload fields, except `topic`: it is the `Topic` header, and a
 * push service keeps only the newest message of one topic for an offline device.
 *
 * 201 is ok. 404 and 410 say that the subscription is gone: the result has `gone: true`, and
 * the service deletes the subscription row. 429 and 5xx are retried. A subscription whose keys
 * cannot encrypt is permanent and gone.
 */
export class WebPushChannel extends BaseDriver implements Channel {
  readonly config: WebPushChannelConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('webpush', CHANNEL_SPEC_VERSION, ['action', 'subscriptions']);
    this.config = webPushChannelConfig.parse(cfg);
    this.fetch = deps.fetch ?? providerFetch;
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    const subscription = parseSubscription(this.name, recipient.address);
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    const extra = { ...message.providerOptions?.webpush };
    delete extra.topic;
    const topic = topicOf(message.providerOptions?.webpush);
    const payload = JSON.stringify({
      title: message.title ?? '',
      body: message.text,
      ...(message.action ? { url: message.action.url, action: message.action.label } : {}),
      ...(message.data ? { data: message.data } : {}),
      id: message.id,
      type: message.type,
      ...extra,
    });
    let details: ReturnType<typeof webpush.generateRequestDetails>;
    try {
      details = webpush.generateRequestDetails(subscription, payload, {
        vapidDetails: this.config.vapid,
        TTL: this.config.ttlSeconds,
        urgency: this.config.urgency,
        contentEncoding: 'aes128gcm',
        ...(topic !== undefined ? { topic } : {}),
      });
    } catch (cause) {
      if (cause instanceof Error && /payload|too long|4078/i.test(cause.message)) return { permanent: 'payload too large' };
      if (cause instanceof Error && /vapid/i.test(cause.message)) {
        throw new LaunchwrightError('notify.webpush.vapid', 'The VAPID keys cannot sign a request. Check config notify.drivers.webpush.vapid.', { cause });
      }
      return { permanent: 'subscription keys cannot encrypt', gone: true };
    }
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(details.headers)) headers[k.toLowerCase()] = String(v);
    const answer = await send(this.fetch, {
      method: details.method,
      url: details.endpoint,
      headers,
      body: details.body === null ? undefined : new Uint8Array(details.body),
      timeoutMs: this.config.timeoutMs,
    });
    return isAnswer(answer) ? resultOf(answer) : answer;
  }
}

function resultOf(a: Answer): ChannelResult {
  if (a.status === 404 || a.status === 410) return { permanent: `HTTP ${a.status} subscription gone`, gone: true };
  if (a.status === 413) return { permanent: 'HTTP 413 payload too large' };
  return byStatus(a);
}

/** Parses the subscription JSON of an address. Throws `notify.channel.address`. */
export function parseSubscription(driver: string, address: string): PushSubscriptionJson {
  let raw: unknown;
  try {
    raw = JSON.parse(address);
  } catch (cause) {
    badAddress(driver, 'a push subscription JSON', cause);
  }
  const parsed = pushSubscription.safeParse(raw);
  if (!parsed.success) badAddress(driver, 'a push subscription JSON with an https endpoint and keys');
  return parsed.data;
}

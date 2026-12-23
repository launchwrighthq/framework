import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type Answer, badAddress, byStatus, type Fetch, isAnswer, providerFetch, safeCode, send } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelReceipt, type ChannelResult, type ReceiptsResult, refuseMedia } from './contract.mts';

/** Config of the `expo` channel (Expo push API). */
export const expoChannelConfig = z.strictObject({
  /** The Expo access token, when the project turned on enhanced push security. */
  accessToken: z.string().min(1).optional(),
  endpoint: z.url().default('https://exp.host/--/api/v2/push/send'),
  /** The route of the push receipts. */
  receiptsEndpoint: z.url().default('https://exp.host/--/api/v2/push/getReceipts'),
  sound: z.enum(['default']).nullable().default('default'),
  /** Android channel id, for example `default`. */
  channelId: z.string().min(1).optional(),
  ttlSeconds: z.number().int().min(0).optional(),
  priority: z.enum(['default', 'normal', 'high']).default('default'),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type ExpoChannelConfig = z.infer<typeof expoChannelConfig>;

const TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/;

interface ExpoTicket {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string; expoPushToken?: string };
}

interface ExpoAnswer {
  data?: ExpoTicket | ExpoTicket[];
  errors?: Array<{ code?: string }>;
}

/** Ticket errors that a retry can help. */
const RETRY = new Set(['MessageRateExceeded']);

/**
 * Expo push (`POST /--/api/v2/push/send`), one message per request. The address is an Expo push
 * token, kept in `notify_subscriptions`. The push ticket answers at once. A ticket error
 * `DeviceNotRegistered` gives `{ permanent, gone: true }`, so the service deletes the token.
 * `MessageRateExceeded`, 429 and 5xx are retried. `receipts()` reads the later APNs and FCM answer
 * (`POST /--/api/v2/push/getReceipts`); the job `notify.push_receipts` calls it.
 */
export class ExpoChannel extends BaseDriver implements Channel {
  readonly config: ExpoChannelConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('expo', CHANNEL_SPEC_VERSION, ['action', 'subscriptions', 'receipts']);
    this.config = expoChannelConfig.parse(cfg);
    this.fetch = deps.fetch ?? providerFetch;
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    if (!TOKEN.test(recipient.address)) badAddress(this.name, 'an Expo push token');
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    const c = this.config;
    const body = {
      to: recipient.address,
      body: message.text,
      ...(message.title ? { title: message.title } : {}),
      data: { ...message.data, id: message.id, type: message.type, ...(message.action ? { url: message.action.url } : {}) },
      ...(c.sound ? { sound: c.sound } : {}),
      ...(c.channelId ? { channelId: c.channelId } : {}),
      ...(c.ttlSeconds !== undefined ? { ttl: c.ttlSeconds } : {}),
      priority: c.priority,
      ...message.providerOptions?.expo,
    };
    const answer = await this.post(c.endpoint, body);
    return isAnswer(answer) ? resultOf(answer) : answer;
  }

  async receipts(ids: readonly string[]): Promise<ReceiptsResult> {
    if (ids.length === 0) return { receipts: new Map() };
    const answer = await this.post(this.config.receiptsEndpoint, { ids });
    if (isAnswer(answer)) return receiptsOf(answer);
    return 'ok' in answer ? { receipts: new Map() } : answer;
  }

  private post(url: string, body: Record<string, unknown>): Promise<Answer | ChannelResult> {
    const { accessToken, timeoutMs } = this.config;
    return send(this.fetch, {
      method: 'POST',
      url,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      timeoutMs,
    });
  }
}

function receiptsOf(a: Answer): ReceiptsResult {
  const e = (a.json ?? {}) as { data?: Record<string, ExpoTicket>; errors?: ExpoAnswer['errors'] };
  if (a.status !== 200) {
    const failure = byStatus(a, safeCode(e.errors?.[0]?.code));
    return 'ok' in failure ? { receipts: new Map() } : failure;
  }
  const receipts = new Map<string, ChannelReceipt>();
  for (const [id, r] of Object.entries(e.data ?? {})) {
    const code = safeCode(r.details?.error) ?? 'unknown';
    receipts.set(id, r.status === 'ok' ? { ok: true } : { failed: code, ...(code === 'DeviceNotRegistered' ? { gone: true } : {}) });
  }
  return { receipts };
}

function resultOf(a: Answer): ChannelResult {
  const e = (a.json ?? {}) as ExpoAnswer;
  if (a.status !== 200) return byStatus(a, safeCode(e.errors?.[0]?.code));
  const ticket = Array.isArray(e.data) ? e.data[0] : e.data;
  if (ticket?.status === 'ok') return typeof ticket.id === 'string' ? { ok: true, id: ticket.id } : { ok: true };
  const code = safeCode(ticket?.details?.error) ?? 'unknown';
  if (code === 'DeviceNotRegistered') return { permanent: `ticket ${code}`, gone: true };
  if (RETRY.has(code)) return { retry: null, reason: `ticket ${code}` };
  return { permanent: `ticket ${code}` };
}

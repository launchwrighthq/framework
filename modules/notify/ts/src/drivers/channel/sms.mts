import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type Answer, badAddress, byStatus, type Fetch, isAnswer, providerFetch, safeCode, send } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult, refuseMedia } from './contract.mts';

const E164 = /^\+[1-9]\d{6,14}$/;

/** Config of the `sms` channel (Twilio Messages API). Set `from` or `messagingServiceSid`. */
export const smsChannelConfig = z
  .strictObject({
    accountSid: z.string().regex(/^AC[0-9a-fA-F]{32}$/, 'a Twilio account SID starts with AC'),
    /** The auth token. It goes only into the basic auth header. */
    authToken: z.string().min(1),
    /** The sender number in E.164 form, or an alphanumeric sender id. */
    from: z.string().min(1).optional(),
    messagingServiceSid: z.string().regex(/^MG[0-9a-fA-F]{32}$/, 'a messaging service SID starts with MG').optional(),
    endpoint: z.url().default('https://api.twilio.com'),
    timeoutMs: z.number().int().positive().default(15_000),
  })
  .refine((c) => c.from !== undefined || c.messagingServiceSid !== undefined, { message: 'set from or messagingServiceSid', path: ['from'] });
export type SmsChannelConfig = z.infer<typeof smsChannelConfig>;

/** Twilio error codes for a number that cannot take a message. */
const GONE = new Set(['21211', '21614', '21610', '21612']);

/**
 * SMS through Twilio (`POST /2010-04-01/Accounts/<sid>/Messages.json`, form encoded, basic auth).
 * The address is a phone number in E.164 form. The text is the title and the text, and the action
 * URL on its own line. 201 is ok with the message SID. A Twilio error code for a bad or opted-out
 * number gives `{ permanent, gone: true }`.
 */
export class SmsChannel extends BaseDriver implements Channel {
  readonly config: SmsChannelConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('sms', CHANNEL_SPEC_VERSION, ['action']);
    this.config = smsChannelConfig.parse(cfg);
    this.fetch = deps.fetch ?? providerFetch;
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    if (!E164.test(recipient.address)) badAddress(this.name, 'a phone number in E.164 form');
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    const c = this.config;
    const lines = [message.title, message.text, message.action?.url].filter((l): l is string => l !== undefined && l !== '');
    const form = new URLSearchParams({ To: recipient.address, Body: lines.join('\n') });
    if (c.messagingServiceSid) form.set('MessagingServiceSid', c.messagingServiceSid);
    else if (c.from) form.set('From', c.from);
    for (const [k, v] of Object.entries(message.providerOptions?.sms ?? {})) form.set(k, String(v));
    const answer = await send(this.fetch, {
      method: 'POST',
      url: `${c.endpoint.replace(/\/+$/, '')}/2010-04-01/Accounts/${c.accountSid}/Messages.json`,
      headers: {
        authorization: `Basic ${Buffer.from(`${c.accountSid}:${c.authToken}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: form.toString(),
      timeoutMs: c.timeoutMs,
    });
    return isAnswer(answer) ? resultOf(answer) : answer;
  }
}

function resultOf(a: Answer): ChannelResult {
  const t = (a.json ?? {}) as { sid?: unknown; code?: unknown };
  if (a.status === 200 || a.status === 201) return typeof t.sid === 'string' ? { ok: true, id: t.sid } : { ok: true };
  const code = safeCode(t.code);
  if (a.status === 400 && code !== undefined && GONE.has(code)) return { permanent: `HTTP 400 ${code} number unreachable`, gone: true };
  return byStatus(a, code);
}

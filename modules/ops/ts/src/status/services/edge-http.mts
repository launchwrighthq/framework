// The outbound calls of the status Worker: a signed post to the status app, a health check and a
// Telegram message. The Worker runtime has no synchronous HMAC, so the signature comes from
// WebCrypto. It is the `Lw-Signature` v2 scheme of `webhooks`, which `lwSignature` verifies.
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest } from '@launchwrighthq/kernel/fetch';

/** The longest wait for one answer, in ms. */
export const EDGE_TIMEOUT_MS = 10_000;
/** Telegram refuses a message text over 4 096 characters. */
const TELEGRAM_LIMIT = 4096;
const AREA = 'ops.status.edge';
/** Every HTTP status, so a call returns the status in place of an error. */
export const ANY_STATUS: readonly number[] = Array.from({ length: 500 }, (_, i) => i + 100);

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** `t=<unix seconds>,v2=<hex HMAC-SHA256 of "<t>.<delivery id>.<body>">`, keyed with the secret as UTF-8. */
export async function signLwHeader(secret: string, timestampSec: number, deliveryId: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestampSec}.${deliveryId}.${body}`));
  return `t=${timestampSec},v2=${hex(mac)}`;
}

/** Text cut to `max` UTF-16 units, without a lone half of a surrogate pair at the end. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

export interface SignedPost {
  fetch: ProviderFetch;
  clock: Clock;
  url: string;
  /** The JSON text of the body, as signed. */
  body: string;
  secret: string;
}

/** Posts a JSON body with `Lw-Signature` and a fresh `Lw-Delivery` id. Gives the HTTP status. Throws `ops.status.edge.unavailable` when no answer comes. */
export async function postSigned(p: SignedPost): Promise<number> {
  const delivery = crypto.randomUUID();
  const signature = await signLwHeader(p.secret, Math.floor(p.clock.now() / 1000), delivery, p.body);
  const res = await providerRequest(p.fetch, {
    area: AREA,
    supplier: 'status app',
    what: 'signed post',
    req: { method: 'POST', url: p.url, body: p.body, headers: { 'content-type': 'application/json', 'Lw-Signature': signature, 'Lw-Delivery': delivery } },
    expect: 'text',
    allow: ANY_STATUS,
    timeoutMs: EDGE_TIMEOUT_MS,
  });
  return res.status;
}

/** True when `url` answers 2xx within the timeout. */
export async function answers(fetchFn: ProviderFetch, url: string): Promise<boolean> {
  try {
    const res = await providerRequest(fetchFn, { area: AREA, supplier: 'status app', what: 'health', req: { url }, expect: 'text', accept: '*/*', allow: ANY_STATUS, timeoutMs: EDGE_TIMEOUT_MS });
    return res.status >= 200 && res.status < 300;
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === `${AREA}.unavailable`) return false;
    throw err;
  }
}

export interface ChatTarget {
  fetch: ProviderFetch;
  botToken: string;
  chatId: string;
}

/**
 * Sends one HTML message straight to the chat through the Bot API. The caller escapes every
 * value. Throws a LaunchwrightError `ops.status.edge.<suffix>` that names the host only, never
 * the token.
 */
export async function sendToChat(chat: ChatTarget, text: string): Promise<void> {
  const res = await providerRequest(chat.fetch, {
    area: AREA,
    supplier: 'telegram',
    what: 'sendMessage',
    req: { method: 'POST', url: `https://api.telegram.org/bot${chat.botToken}/sendMessage`, json: { chat_id: chat.chatId, text: cutText(text, TELEGRAM_LIMIT), parse_mode: 'HTML', link_preview_options: { is_disabled: true } } },
    timeoutMs: EDGE_TIMEOUT_MS,
  });
  if ((res.body as { ok?: unknown } | null)?.ok !== true) throw new LaunchwrightError(`${AREA}.read`, 'telegram: api.telegram.org answered without ok: true on sendMessage', { context: { status: res.status } });
}

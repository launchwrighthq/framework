// The browser side of the partner pixels: fires the answer of `pendingPixels()` on the tags of Meta,
// TikTok and Google. Each call names its pixel, so a page with the pixels of two partners sends
// each event to one pixel only. The server gives each event once; the setup and the page call of a
// pixel run once per tag. The app loads the vendor snippets and decides on consent; this file only
// calls the tags that the page has. It also gives the server the browser ids that the tags wrote.
import { cookieCsrf, PartnersClientError, type PartnersFetch, type PendingPixel, type PendingPixelEvent, type PendingPixelsAnswer } from './queries.mts';

export type Fbq = (...args: unknown[]) => void;
export type Gtag = (...args: unknown[]) => void;

/** One TikTok pixel: the page call and the events. */
export interface TiktokInstance {
  page(): void;
  track(event: string, properties: Record<string, unknown>, options: { event_id: string }): void;
}

/** The `ttq` of the TikTok snippet, after `ttq.load(code)` of each pixel. */
export interface Ttq {
  instance(code: string): TiktokInstance;
}

/** The tag functions of the page. A type whose tag is absent fires nothing. */
export interface PixelTags {
  fbq?: Fbq;
  ttq?: Ttq;
  gtag?: Gtag;
}

/** The pixel ids that each tag set up, so a second answer neither sets up a pixel again nor repeats its page call. */
const started = new WeakMap<object, Set<string>>();

function startsNow(tag: object, id: string): boolean {
  const seen = started.get(tag) ?? new Set<string>();
  started.set(tag, seen);
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}

function amount(e: PendingPixelEvent): Record<string, unknown> {
  return { ...(e.value !== undefined ? { value: e.value } : {}), ...(e.currency !== undefined ? { currency: e.currency } : {}) };
}

function fireMeta(fbq: Fbq, p: PendingPixel): void {
  const id = p.ids.pixelId;
  if (id === null || id === undefined) return;
  if (startsNow(fbq, id)) {
    fbq('set', 'autoConfig', false, id);
    fbq('init', id);
    if (p.pageview !== null) fbq('trackSingle', id, p.pageview);
  }
  for (const e of p.events) {
    if (e.name === undefined) continue;
    fbq('trackSingle', id, e.name, { ...amount(e), ...(e.contentIds !== undefined ? { content_ids: e.contentIds } : {}) }, { eventID: e.eventId });
  }
}

function fireTiktok(ttq: Ttq, p: PendingPixel): void {
  const code = p.ids.pixelCode;
  if (code === null || code === undefined) return;
  const pixel = ttq.instance(code);
  if (startsNow(ttq, code) && p.pageview !== null) pixel.page();
  for (const e of p.events) {
    if (e.name === undefined) continue;
    const contents = e.contentIds !== undefined ? { content_type: 'product', contents: e.contentIds.map((id) => ({ content_id: id })) } : {};
    pixel.track(e.name, { ...amount(e), ...contents }, { event_id: e.eventId });
  }
}

/** GA4 takes `transaction_id` on `purchase` alone, so no other GA4 event carries it. */
function fireGoogle(gtag: Gtag, p: PendingPixel): void {
  const tagId = p.ids.tagId ?? null;
  const measurementId = p.ids.measurementId ?? null;
  for (const id of [tagId, measurementId]) if (id !== null && startsNow(gtag, id)) gtag('config', id, { send_page_view: p.pageview !== null });
  for (const e of p.events) {
    if (e.sendTo !== undefined && tagId !== null) gtag('event', 'conversion', { send_to: e.sendTo, transaction_id: e.eventId, ...amount(e) });
    if (e.gaEvent !== undefined && measurementId !== null) gtag('event', e.gaEvent, { send_to: measurementId, ...(e.gaEvent === 'purchase' ? { transaction_id: e.eventId } : {}), ...amount(e) });
  }
}

/** Fires each pixel of the answer on its tag. */
export function firePixels(answer: PendingPixelsAnswer, tags: PixelTags): void {
  for (const p of answer.pixels) {
    if (p.type === 'meta' && tags.fbq !== undefined) fireMeta(tags.fbq, p);
    if (p.type === 'tiktok' && tags.ttq !== undefined) fireTiktok(tags.ttq, p);
    if (p.type === 'google' && tags.gtag !== undefined) fireGoogle(tags.gtag, p);
  }
}

/** The tags that the vendor snippets put on the page, such as `window.fbq`. */
export function pageTags(win: { fbq?: unknown; ttq?: unknown; gtag?: unknown }): PixelTags {
  const isFn = (v: unknown): v is (...args: unknown[]) => void => typeof v === 'function';
  const ttq = win.ttq as Partial<Ttq> | undefined;
  return {
    ...(isFn(win.fbq) ? { fbq: win.fbq } : {}),
    ...(typeof ttq?.instance === 'function' ? { ttq: ttq as Ttq } : {}),
    ...(isFn(win.gtag) ? { gtag: win.gtag } : {}),
  };
}

/** The browser ids that a server event carries, by the name of their vendor. */
export type PixelBrowserIds = Partial<Record<'fbp' | 'fbc' | 'ttp' | 'ttclid' | 'gclid' | 'gbraid' | 'wbraid' | 'ga_client_id', string>>;

/** The page of the ids: `document.cookie`, `location.search` and the time in milliseconds. */
export interface BrowserIdPage {
  cookie: string;
  search: string;
  now: number;
}

/**
 * The browser ids of the page: the cookies of the vendor tags and the click ids of the address. An
 * `fbclid` in the address makes the `fbc` that Meta defines, before the tag writes its cookie.
 */
export function browserIdsOf(page: BrowserIdPage): PixelBrowserIds {
  const query = new URLSearchParams(page.search);
  const cookies = new Map(page.cookie.split(';').map((c) => [c.slice(0, c.indexOf('=')).trim(), c.slice(c.indexOf('=') + 1).trim()]));
  const fbclid = query.get('fbclid');
  const found: Record<string, string | null | undefined> = {
    fbp: cookies.get('_fbp'),
    fbc: fbclid ? `fb.1.${page.now}.${fbclid}` : cookies.get('_fbc'),
    ttp: cookies.get('_ttp'),
    ttclid: query.get('ttclid'),
    gclid: query.get('gclid'),
    gbraid: query.get('gbraid'),
    wbraid: query.get('wbraid'),
    ga_client_id: /^GA\d\.\d+\.(\d+\.\d+)$/.exec(cookies.get('_ga') ?? '')?.[1],
  };
  return Object.fromEntries(Object.entries(found).filter(([, v]) => typeof v === 'string' && v !== '')) as PixelBrowserIds;
}

export interface BrowserIdsOptions {
  /** The origin of the API. Default: the page origin. */
  baseUrl?: string;
  fetch?: PartnersFetch;
  /** The CSRF token of the post. Default: the `__Host-lw_csrf` cookie of the page. */
  csrf?: () => string | undefined;
}

/** Posts the browser ids to `POST /v1/partners/pixels/ids`. Call it after consent. Gives false when there is no id to send. */
export async function postBrowserIds(ids: PixelBrowserIds, opts: BrowserIdsOptions = {}): Promise<boolean> {
  if (Object.keys(ids).length === 0) return false;
  const url = `${opts.baseUrl ?? ''}/v1/partners/pixels/ids`;
  const send: PartnersFetch = opts.fetch ?? ((u, init) => fetch(u, init));
  const csrf = (opts.csrf ?? cookieCsrf)();
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json', ...(csrf !== undefined ? { 'x-csrf-token': csrf } : {}) };
  let res: Response;
  try {
    res = await send(url, { method: 'POST', headers, credentials: 'include', body: JSON.stringify(ids) });
  } catch (cause) {
    throw new PartnersClientError(0, 'partners.client.network', `POST ${url} failed before a response`, { cause });
  }
  if (!res.ok) throw new PartnersClientError(res.status, 'partners.client.http', `${url} answered ${res.status}`);
  return true;
}

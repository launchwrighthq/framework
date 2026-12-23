// The addresses of a link, one per face: the web page, the Mini App and the bot chat of the brand,
// the page of a landing link, and the bot of a bot link. They come from the share URLs of
// `referrals`, so the address that a partner copies is the address that a capture adapter reads.
// The proxied faces need a domain. The file is safe for a browser.
import { CLICK_PARAM, type LinkParam, placeholderNames, type ShareOptions, shareLinks, START_PAYLOAD_MAX, STARTAPP_PAYLOAD_MAX, startPayloadTemplate } from '@launchwrighthq/referrals/client';

/** The faces in the order of every list of addresses. */
export const FACE_ORDER = ['web', 'landing', 'miniapp', 'miniappProxied', 'bot', 'botProxied', 'botBare'] as const;
export type FaceKind = (typeof FACE_ORDER)[number];

export interface LinkFace {
  kind: FaceKind;
  url: string;
}

/** The longest `startapp` value of a Mini App link and `start` value of a bot link, in characters. */
export const STARTAPP_MAX = STARTAPP_PAYLOAD_MAX;
export const START_MAX = START_PAYLOAD_MAX;

/**
 * The path of the hop on a link domain: `/go/<token>` opens the web face of the app,
 * `/go/<token>/app` the Mini App and `/go/<token>/chat` the bot chat.
 */
export const HOP_PATH = '/go';
export const HOP_FACES = { app: 'app', chat: 'chat' } as const;

/** The path of a landing page: `/l/<slug>` on the app or on a link domain. */
export const LANDING_PAGE_PATH = '/l';

/** The address of a hop face of `token` on the domain `host`. */
export const hopUrl = (host: string, token: string, face?: keyof typeof HOP_FACES): string => `https://${host}${HOP_PATH}/${encodeURIComponent(token)}${face === undefined ? '' : `/${HOP_FACES[face]}`}`;

/**
 * The faces of a direct link with the token `token`. A face whose address config lacks is absent.
 * With the hostname of the link domain, the web face is the hop on that domain, and the Mini App
 * and the bot chat get their proxied faces there too.
 */
export function directFaces(token: string, opts: ShareOptions, host: string | null = null): LinkFace[] {
  const share = shareLinks(token, opts);
  const out: LinkFace[] = [];
  if (share.web !== null) out.push({ kind: 'web', url: host === null ? share.web : hopUrl(host, token) });
  if (share.telegram !== null && token.length <= STARTAPP_MAX) {
    out.push({ kind: 'miniapp', url: share.telegram });
    if (host !== null) out.push({ kind: 'miniappProxied', url: hopUrl(host, token, 'app') });
  }
  if (share.bot !== null && token.length <= START_MAX) {
    out.push({ kind: 'bot', url: share.bot });
    if (host !== null) out.push({ kind: 'botProxied', url: hopUrl(host, token, 'chat') });
  }
  return out;
}

/** The one face of a landing link: the page of its placement, on the link domain when the link has one. None without a placement or a web origin. */
export function landingFaces(slug: string | undefined, opts: ShareOptions, host: string | null = null): LinkFace[] {
  const origin = host === null ? opts.origin?.replace(/\/+$/, '') : `https://${host}`;
  return slug === undefined || origin === undefined || origin === '' ? [] : [{ kind: 'landing', url: `${origin}${LANDING_PAGE_PATH}/${slug}` }];
}

/** The faces of a bot link, which opens the bot `username` of the partner. The bare address of the bot counts for its default link alone. */
export function botFaces(username: string | null, token: string, opts: { isDefault: boolean }): LinkFace[] {
  if (username === null) return [];
  const share = shareLinks(token, { bot: username });
  const out: LinkFace[] = [];
  if (share.telegram !== null) out.push({ kind: 'miniapp', url: share.telegram });
  if (share.bot !== null) out.push({ kind: 'bot', url: share.bot });
  if (opts.isDefault) out.push({ kind: 'botBare', url: `https://t.me/${encodeURIComponent(username)}` });
  return out;
}

const START_VALUE = /([?&]start(?:app)?=)([^&#]*)$/;

const withQuery = (url: string, names: readonly string[]): string => names.reduce((out, name) => `${out}${out.includes('?') ? '&' : '?'}${name}={${name}}`, url);
const withPayload = (url: string, names: readonly string[]): string => url.replace(START_VALUE, (_, key: string, token: string) => key + startPayloadTemplate({ token }, names));

/**
 * The address that a partner copies into an ad network: the address of the face with `{name}` for
 * each enabled parameter that keeps its own name. A `start` value holds 64 characters, so both
 * faces of the bot chat take the click id alone.
 */
export function copiedAddress(face: LinkFace, params: readonly LinkParam[]): string {
  const names = placeholderNames(params);
  if (names.length === 0 || face.kind === 'botBare') return face.url;
  if (face.kind === 'miniapp') return withPayload(face.url, names);
  const click = names.filter((name) => name === CLICK_PARAM);
  if (face.kind === 'bot') return withPayload(face.url, click);
  return withQuery(face.url, face.kind === 'botProxied' ? click : names);
}

/** The characters that the `start` value of a copied address leaves for the click id, or null for an address that carries none. */
export function clickIdRoom(address: string): number | null {
  const payload = START_VALUE.exec(address)?.[2];
  const slot = `{${CLICK_PARAM}}`;
  return payload === undefined || !payload.includes(slot) ? null : START_MAX - payload.length + slot.length;
}

/** The length of the `start` or `startapp` value of an address, or null for an address without one. */
export const payloadLength = (address: string): number | null => START_VALUE.exec(address)?.[2]?.length ?? null;

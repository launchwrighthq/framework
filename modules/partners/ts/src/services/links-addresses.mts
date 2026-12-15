// The addresses of a link, one per face: the web page, the Mini App and the bot chat of the brand.
// They come from the share URLs of `referrals`, so the address that a partner copies is the address
// that a capture adapter reads. The proxied faces need a domain, and the bare bot face a partner bot.
import { type ShareOptions, shareLinks } from '@launchwrighthq/referrals/client';

/** The faces in the order of every list of addresses. */
export const FACE_ORDER = ['web', 'miniapp', 'miniappProxied', 'bot', 'botProxied', 'botBare'] as const;
export type FaceKind = (typeof FACE_ORDER)[number];

export interface LinkFace {
  kind: FaceKind;
  url: string;
}

/** The longest `startapp` value of a Mini App link and `start` value of a bot link, in characters. */
export const STARTAPP_MAX = 512;
export const START_MAX = 64;

/**
 * The path of the hop on a link domain: `/go/<token>` opens the web face of the app,
 * `/go/<token>/app` the Mini App and `/go/<token>/chat` the bot chat.
 */
export const HOP_PATH = '/go';
export const HOP_FACES = { app: 'app', chat: 'chat' } as const;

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

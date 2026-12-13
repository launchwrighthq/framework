// The share URLs of a link token, one per framework capture format. The server and the client use
// the same builder, so the link that a user shares is the link that the capture adapters read.
import type { ShareLinks } from './types.mts';

/** Where each format points. A format without its address gives null. */
export interface ShareOptions {
  /** The web origin, for example `https://app.example.com`. */
  origin?: string;
  /** The path of the web link. Default `/`. */
  path?: string;
  /** The bot username, without `@`. */
  bot?: string;
  /** The short name of the Mini App of `bot`. Without it the link opens the main Mini App of the bot. */
  app?: string;
}

const TELEGRAM = 'https://t.me';

/** The web, Mini App and bot links of `token`. */
export function shareLinks(token: string, opts: ShareOptions = {}): ShareLinks {
  const value = encodeURIComponent(token);
  const origin = opts.origin?.replace(/\/+$/, '');
  const path = opts.path ?? '/';
  const bot = opts.bot?.replace(/^@/, '');
  const app = opts.app === undefined ? '' : `/${encodeURIComponent(opts.app)}`;
  return {
    web: origin === undefined || origin === '' ? null : `${origin}${path.startsWith('/') ? path : `/${path}`}${path.includes('?') ? '&' : '?'}ref=${value}`,
    telegram: bot === undefined || bot === '' ? null : `${TELEGRAM}/${encodeURIComponent(bot)}${app}?startapp=${value}`,
    bot: bot === undefined || bot === '' ? null : `${TELEGRAM}/${encodeURIComponent(bot)}?start=${value}`,
  };
}

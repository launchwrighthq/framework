// The addresses of the share URLs of `referrals`, which every address of a link starts from.
import { AUTH } from '@launchwrighthq/auth';
import { CONFIG, type Container } from '@launchwrighthq/kernel';
import type { ReferralsConfig } from '@launchwrighthq/referrals';
import type { ShareOptions } from '@launchwrighthq/referrals/client';

/** The web origin is `auth.baseUrl`; the path, the bot and the Mini App come from `referrals.share`. */
export function shareOptionsOf(app: Container): ShareOptions {
  const share = app.get(CONFIG).section<ReferralsConfig>('referrals').share;
  const origin = app.get(AUTH).config.baseUrl;
  return { path: share.path, ...(origin !== undefined ? { origin } : {}), ...(share.bot !== null ? { bot: share.bot } : {}), ...(share.app !== null ? { app: share.app } : {}) };
}

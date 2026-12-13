// `captureReferral()`: reads the referral of the page that the visitor arrived on and posts it once,
// as the auth client posts a first touch. The server keeps the first touch of the visitor cookie,
// so a second post changes nothing.
import type { ArrivalInput, ReferralsClient } from './queries.mts';
import type { CaptureResult } from './types.mts';

/** The parts of `window.location` that the capture reads. */
export interface CaptureLocation {
  pathname: string;
  search: string;
}

/** The part of `window.Telegram.WebApp` that the capture reads. */
export interface TelegramWebAppLike {
  initDataUnsafe?: { start_param?: string };
}

export interface CaptureOptions {
  /** Default: `window.location`. */
  location?: CaptureLocation;
  /** Default: `window.Telegram.WebApp`. */
  telegram?: TelegramWebAppLike;
}

/**
 * The arrival of the page: a web arrival when the query has `ref`, else a Telegram arrival from the
 * Mini App start parameter (`initDataUnsafe.start_param`, else the `tgWebAppStartParam` query key).
 * Null when the page carries no referral.
 */
export function arrivalOf(opts: CaptureOptions = {}): ArrivalInput | null {
  const win = globalThis as { location?: CaptureLocation; Telegram?: { WebApp?: TelegramWebAppLike } };
  const location = opts.location ?? win.location;
  const query = new URLSearchParams(location?.search ?? '');
  if (location !== undefined && (query.get('ref') ?? '') !== '') return { kind: 'web', url: `${location.pathname}${location.search}` };
  const startParam = (opts.telegram ?? win.Telegram?.WebApp)?.initDataUnsafe?.start_param ?? query.get('tgWebAppStartParam') ?? '';
  return startParam === '' ? null : { kind: 'telegram', startParam };
}

/** Posts the arrival of the page to `POST /v1/referrals/capture`. Gives `none` without a call when the page carries no referral. */
export async function captureReferral(client: Pick<ReferralsClient, 'capture'>, opts: CaptureOptions = {}): Promise<CaptureResult> {
  const arrival = arrivalOf(opts);
  if (arrival === null) return 'none';
  return (await client.capture(arrival)).outcome;
}

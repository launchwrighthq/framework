// `captureReferral()`: reads the referral of the page that the visitor arrived on and posts it once,
// as the auth client posts a first touch. The server keeps the first touch of the visitor cookie,
// so a second post changes nothing.
import type { LinkTarget } from '../../services/link-params.mts';
import type { CapturedLink } from './parse.mts';
import type { ArrivalInput } from './queries.mts';
import type { CaptureAnswer } from './types.mts';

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

/** The capture call of `createReferralsClient`. */
export interface CaptureCall {
  capture(arrival: ArrivalInput): Promise<CaptureAnswer & { target?: LinkTarget | null }>;
}

/**
 * Posts the arrival of the page to `POST /v1/referrals/capture`. Open `target` when it is not null:
 * it is the item that the link of the page names. Gives `none` without a call when the page carries
 * no referral.
 */
export async function captureReferral(client: CaptureCall, opts: CaptureOptions = {}): Promise<CapturedLink> {
  const arrival = arrivalOf(opts);
  if (arrival === null) return { outcome: 'none', target: null };
  const { outcome, target } = await client.capture(arrival);
  return { outcome, target: target ?? null };
}

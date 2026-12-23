// How a visitor arrived: through a partner bot, through a referral link, or by itself. The server
// holds the referral on the visitor cookie, so the sign-up that follows takes it.
import type { FetchFn, PagePayload } from '@launchwrighthq/client';
import { type BotLaunchOptions, partnerBotLaunch } from '@launchwrighthq/partners/client';
import { type CaptureOptions, captureReferral, createReferralsClient, type LinkTarget } from '@launchwrighthq/referrals/client';

export interface ArrivalOptions extends Pick<BotLaunchOptions, 'baseUrl' | 'csrf'> {
  fetch: FetchFn;
  /** Default: `window.Telegram.WebApp`. */
  telegram?: NonNullable<BotLaunchOptions['telegram']> & NonNullable<CaptureOptions['telegram']>;
  /** Default: `window.location`. */
  location?: { pathname: string; search: string };
}

export interface ClientArrival {
  /** The item that the link of the page names, or null for the main page. */
  target: Promise<LinkTarget | null>;
  /** The fetch of the `initData` sign-in. It waits for the arrival, so the new user gets the referral. */
  sessionFetch: FetchFn;
}

/**
 * Sends the arrival of the page. A failed call is logged and opens the main page: a lost referral
 * must not stop the sign-in.
 */
export function startArrival(opts: ArrivalOptions): ClientArrival {
  const logged = (cause: unknown): null => {
    console.error('[playground] The arrival of the page did not reach the server', cause);
    return null;
  };
  const arrive = async (): Promise<{ bot: boolean; target: LinkTarget | null }> => {
    const launch = await partnerBotLaunch(opts);
    if (launch.outcome !== 'none') return { bot: true, target: launch.target };
    const { target } = await captureReferral(createReferralsClient(opts), opts);
    return { bot: false, target };
  };
  const arrived = arrive().catch(logged);
  return {
    target: arrived.then((a) => a?.target ?? null),
    async sessionFetch(url, init) {
      const launch = await arrived;
      const res = await opts.fetch(url, init);
      // The second launch gives the start of the reader in the partner bot its new app user.
      if (res.ok && launch?.bot === true) void partnerBotLaunch(opts).catch(logged);
      return res;
    },
  };
}

/** The page of a target, below the mount and the locale segment of the document. The Discover page searches for the item. */
export function targetHref(target: LinkTarget, page: Pick<PagePayload, 'base' | 'segments' | 'locale'>): string {
  const segment = page.segments[page.locale] ?? page.locale;
  return `${page.base.replace(/\/+$/, '')}/${segment}/discover?${new URLSearchParams({ q: target.key }).toString()}`;
}

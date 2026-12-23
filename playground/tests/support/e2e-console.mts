// The browser side of the console e2e tests: an operator sign-in, the fixture console, the wait
// for a saved preference, and a hold on API answers, so a test sees the state before the data.
import { join } from 'node:path';
import type { Page, Request, Route } from '@playwright/test';

/** The path of the operator sign-in of the app server. `name` sets the display name. */
export const OPERATOR_PATH = '/__e2e/operator';
/** The display name of an operator when the request names none. */
export const OPERATOR_NAME = 'Ada Lovelace';
/** The label of the role of each operator: the footer shows it. */
export const OPERATOR_ROLE = 'Support lead';

/** The path of the partner link fixture of the app server. */
export const PARTNER_PATH = '/__e2e/partner';
/** The path that makes a user of the visitor of the request and signs it in. */
export const JOIN_PATH = '/__e2e/join';
/** The path that seeds the Telegram accounts of the showcase. */
export const USERBOTS_PATH = '/__e2e/userbots';
/** The credits of the welcome credits offer of the `seed=offer` link. */
export const OFFER_CREDITS = 25;
/** Whose link the partner fixture mints: the owner, a new member, or an operator's Log in as. */
export type PartnerLinkFor = 'owner' | 'member' | 'operator';
/** The host of the partner console (config `partners.host`). A `.localhost` name reaches this machine. */
export const PARTNER_HOST = 'partners.localhost';

/**
 * A new partner and a one-time link of its console, on the partner host at the port of the
 * worker. `leaves` are the leaves of a new member.
 */
export async function partnerLink(page: Page, linkFor: PartnerLinkFor, leaves: readonly string[] = []): Promise<string> {
  return (await seededPartner(page, { for: linkFor, leaves: leaves.join(',') })).link;
}

/**
 * A partner with the partner program seed (links, a goal, users, payments, CPA lines) and the
 * link of its owner. With `payout`, the partner holds an open payout request. With `integrations`,
 * it also holds the integrations seed: a postbacks and a Meta integration, deliveries, a tag and a
 * key. With `campaigns`, it holds a manual EUR campaign and an imported Meta campaign. With `bots`,
 * it holds a bot request, an active bot with a bot link and starts, and a broadcast draft. With
 * `refund`, the first payment of the seed is refunded in full.
 */
export function programPartner(page: Page, opts: { payout?: boolean; integrations?: boolean; campaigns?: boolean; bots?: boolean; realtime?: boolean; refund?: boolean } = {}): Promise<{ slug: string; link: string }> {
  const named = { integrations: opts.integrations, campaigns: opts.campaigns, bots: opts.bots, realtime: opts.realtime, refund: opts.refund };
  const seed = Object.entries(named).find(([, on]) => on === true)?.[0] ?? 'program';
  return seededPartner(page, { for: 'owner', leaves: '', seed, ...(opts.payout === true ? { payout: '1' } : {}) });
}

/** The partner program seed, and the link of a new member who holds `leaves`. */
export function programMember(page: Page, leaves: readonly string[]): Promise<{ slug: string; link: string }> {
  return seededPartner(page, { for: 'member', leaves: leaves.join(','), seed: 'program' });
}

/** A partner whose link `offerToken` gives the welcome credits, and the link of its owner. */
export function offerPartner(page: Page): Promise<{ slug: string; link: string; offerToken: string | null }> {
  return seededPartner(page, { for: 'owner', leaves: '', seed: 'offer' });
}

/** A partner with the landings seed: two live domains, a live landing behind a landing link, a landing in review and a builder draft. */
export function landingsPartner(page: Page): Promise<{ slug: string; link: string; landingSlug: string | null }> {
  return seededPartner(page, { for: 'owner', leaves: '', seed: 'landings' });
}

async function seededPartner(page: Page, params: Record<string, string>): Promise<{ slug: string; link: string; offerToken: string | null; landingSlug: string | null }> {
  const query = new URLSearchParams(params);
  const answer = await page.request.get(`${PARTNER_PATH}?${query.toString()}`);
  if (!answer.ok()) throw new Error(`${PARTNER_PATH} answered ${answer.status()}: ${await answer.text()}`);
  const { slug, url, offerToken, landingSlug } = (await answer.json()) as { slug: string; url: string | null; offerToken?: string | null; landingSlug?: string | null };
  if (url === null) throw new Error('the partner link has no address: config partners.host is not set');
  const link = new URL(url);
  if (link.host !== PARTNER_HOST) throw new Error(`the partner link points at ${link.host}, not at ${PARTNER_HOST}`);
  return { slug, link: `http://${PARTNER_HOST}:${new URL(answer.url()).port}${link.pathname}${link.hash}`, offerToken: offerToken ?? null, landingSlug: landingSlug ?? null };
}

/** Signs in a new operator who holds every leaf. Gives its user id. */
export async function signInOperator(page: Page, name: string = OPERATOR_NAME): Promise<string> {
  const answer = await page.goto(`${OPERATOR_PATH}?${new URLSearchParams({ name }).toString()}`);
  if (answer === null || !answer.ok()) throw new Error(`${OPERATOR_PATH} answered ${answer?.status() ?? 'nothing'}`);
  return ((await answer.json()) as { userId: string }).userId;
}

const FIXTURE_MAIN = join(import.meta.dirname, 'e2e-console-main.tsx');

/** Loads `e2e-console-main.tsx` in place of the console entry, so the fixture pages are in the route table. */
export async function fixtureConsole(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/src/main.tsx',
    (route) => route.fulfill({ contentType: 'text/javascript', body: `import ${JSON.stringify(`/@fs${FIXTURE_MAIN}`)};` }),
  );
}

/** Resolves when the console has saved the preference `key` on the server. */
export async function preferenceSaved(page: Page, key: string): Promise<void> {
  const path = `/v1/console/preferences/${encodeURIComponent(key)}`;
  const saved = await page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === path);
  if (!saved.ok()) throw new Error(`PUT ${path} answered ${saved.status()}`);
}

/**
 * Opens `path` and resolves when the console has read the preference `key`. A click before the
 * read ends is lost: the read answer replaces the saved value on screen.
 */
export async function gotoWithPreference(page: Page, path: string, key: string): Promise<void> {
  const prefPath = `/v1/console/preferences/${encodeURIComponent(key)}`;
  const read = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === prefPath);
  await page.goto(path);
  const answer = await read;
  if (!answer.ok()) throw new Error(`GET ${prefPath} answered ${answer.status()}`);
  await answer.finished();
}

export interface Hold {
  /** The requests held so far. */
  requests(): Request[];
  /** Lets every held request and each later one through. */
  release(): Promise<void>;
}

/** Holds each API request whose path matches `path` until `release()`. */
export async function holdRequests(page: Page, path: RegExp): Promise<Hold> {
  const held: Route[] = [];
  let open = false;
  const matcher = (url: URL): boolean => path.test(url.pathname);
  const handler = async (route: Route): Promise<void> => {
    if (open) return route.continue();
    held.push(route);
  };
  await page.route(matcher, handler);
  return {
    requests: () => held.map((r) => r.request()),
    release: async () => {
      open = true;
      await Promise.all(held.splice(0).map((r) => r.continue()));
      await page.unroute(matcher, handler);
    },
  };
}

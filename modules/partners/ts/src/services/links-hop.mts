// The hop of a link domain: a request on the hostname of a link domain names a token, and the hop
// gives the address of the app that the face of the token opens. A request on another hostname, or
// a token of a link that the domain cannot serve, finds no link.
import type { Db } from '@launchwrighthq/db';
import { type ShareOptions, shareLinks } from '@launchwrighthq/referrals/client';
import { and, eq, ne } from 'drizzle-orm';
import { domains, links, type LinkRow, partners } from '../schema.mts';
import { doorUrl, START_CODE_MAX } from './landing-page.mts';
import { HOP_FACES, START_MAX } from './links-addresses.mts';

const CLICK = /^[A-Za-z0-9._~-]{1,200}$/;
const PARAM_NAME = /^[a-z][a-z0-9_]{0,31}$/;
/** The query keys that the hop reads itself or that the capture of the app reads. */
const OWN_KEYS = new Set(['ref', 'c', 'click_id']);

export type HopFace = keyof typeof HOP_FACES | 'web';

/** One hop request: the hostname it came on, the token and the face of the path, and its query. */
export interface HopRequest {
  host: string;
  /** The hostname of the app. A hop on it serves every link of `tenantId`. */
  appHost: string | null;
  /** The tenant of the request on the app hostname. A link domain names its own tenant. */
  tenantId: string | null;
  token: string;
  face: HopFace;
  query: URLSearchParams;
}

/**
 * The link of a hop: a link of an active or inactive partner with the token, when the hostname is
 * the app or a domain of the tenant that is ours or that partner's own. Null for anything else.
 */
export async function hopLink(db: Db, req: Pick<HopRequest, 'host' | 'appHost' | 'tenantId' | 'token'>): Promise<LinkRow | null> {
  const host = req.host.toLowerCase();
  const [domain] = host === req.appHost?.toLowerCase() ? [] : await db.select().from(domains).where(eq(domains.hostname, host)).limit(1);
  const tenantId = domain?.tenantId ?? (host === req.appHost?.toLowerCase() ? req.tenantId : null);
  if (tenantId === null) return null;
  const [row] = await db
    .select({ link: links })
    .from(links)
    .innerJoin(partners, and(eq(partners.id, links.partnerId), ne(partners.status, 'removed')))
    .where(and(eq(links.tenantId, tenantId), eq(links.token, req.token)))
    .limit(1);
  if (row === undefined) return null;
  if (domain !== undefined && domain.partnerId !== null && domain.partnerId !== row.link.partnerId) return null;
  return row.link;
}

/** The click id of a hop query: `c`, else `click_id`, when it has the shape of a click id. */
const clickOf = (query: URLSearchParams): string | null => {
  const click = query.get('c') ?? query.get('click_id') ?? '';
  return CLICK.test(click) ? click : null;
};

/**
 * The address that a hop face opens. The web face keeps the link parameters of the query, so the
 * capture of the app reads them. The Mini App carries the click id; the bot chat carries it only
 * when the start value stays within its limit. Null when config gives no address for the face.
 */
export function hopTarget(link: Pick<LinkRow, 'token' | 'code'>, face: HopFace, query: URLSearchParams, share: ShareOptions): string | null {
  const click = clickOf(query);
  if (face === 'app') return doorUrl('telegram', link, click, share);
  if (face === 'chat') {
    const plain = `${link.code <= START_CODE_MAX ? `c${link.code}__` : ''}${link.token}`;
    const clicked = click === null ? plain : `${plain}__c_${click}`;
    return shareLinks(clicked.length <= START_MAX ? clicked : plain, share).bot;
  }
  const web = doorUrl('web', link, click, share);
  if (web === null) return null;
  const url = new URL(web);
  for (const [name, value] of query) if (!OWN_KEYS.has(name) && PARAM_NAME.test(name) && !url.searchParams.has(name)) url.searchParams.set(name, value);
  return url.toString();
}

// The hop of a link domain: a request on the hostname of a link domain names a token, and the hop
// gives the address of the app that the face of the token opens. A request on another hostname, or
// a token of a link that the domain cannot serve, finds no link.
import type { Db } from '@launchwrighthq/db';
import { applyLinkParams, arrivalParams, clickIdOfQuery, type ShareOptions, shareLinks, writeStartPayload } from '@launchwrighthq/referrals/client';
import { and, eq, ne } from 'drizzle-orm';
import { domains, links, type LinkRow, partners } from '../schema.mts';
import { doorUrl, startPayloadOf } from './landing-page.mts';
import { HOP_FACES, START_MAX } from './links-addresses.mts';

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

/**
 * The address that a hop face opens. The hop applies the parameter table of the link to the query,
 * so each face carries the click id and the enabled parameters under their own names. The bot chat
 * takes the ones that fit into its short start value. Null when config gives no address for the face.
 */
export function hopTarget(link: Pick<LinkRow, 'token' | 'code' | 'params'>, face: HopFace, query: URLSearchParams, share: ShareOptions): string | null {
  const cargo = applyLinkParams(link.params, { clickId: clickIdOfQuery(query), params: arrivalParams(query) });
  if (face === 'chat') return shareLinks(writeStartPayload(startPayloadOf(link, cargo), START_MAX), share).bot;
  return doorUrl(face === 'app' ? 'telegram' : 'web', link, cargo, share);
}

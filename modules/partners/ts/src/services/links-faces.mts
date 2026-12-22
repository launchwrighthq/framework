// The addresses of links by their kind: a direct link opens the app, a landing link its landing page
// and a bot link the bot of the partner. One read serves a whole list.
import type { Db } from '@launchwrighthq/db';
import type { ShareOptions } from '@launchwrighthq/referrals/client';
import { inArray } from 'drizzle-orm';
import { landingPlacements, type LinkRow, type PartnerBotRow } from '../schema.mts';
import type { LinkDomain } from './domains-links.mts';
import { botFaces, directFaces, landingFaces, type LinkFace } from './links-addresses.mts';

export interface FaceSources {
  share: ShareOptions;
  /** The domain of each link that has one, by link id. */
  domains: ReadonlyMap<string, LinkDomain>;
  /** The bot of each bot link, by link id. */
  botsOf(linkIds: readonly string[]): Promise<ReadonlyMap<string, PartnerBotRow>>;
}

/** The slug of the landing page of each link that has one, by link id. */
async function slugsOf(db: Db, linkIds: readonly string[]): Promise<Map<string, string>> {
  if (linkIds.length === 0) return new Map();
  const rows = await db
    .select({ linkId: landingPlacements.linkId, slug: landingPlacements.slug })
    .from(landingPlacements)
    .where(inArray(landingPlacements.linkId, [...linkIds]));
  return new Map(rows.map((r) => [r.linkId, r.slug]));
}

/** The addresses of each link, by link id. A landing link with no landing yet has none, and so has the link of a bot that is not live. */
export async function facesOfLinks(db: Db, rows: readonly LinkRow[], from: FaceSources): Promise<Map<string, LinkFace[]>> {
  const idsOf = (kind: string): string[] => rows.filter((l) => l.kind === kind).map((l) => l.id);
  const [slugs, bots] = await Promise.all([slugsOf(db, idsOf('landing')), from.botsOf(idsOf('bot'))]);
  const faces = (l: LinkRow): LinkFace[] => {
    const host = from.domains.get(l.id)?.hostname ?? null;
    if (l.kind === 'landing') return landingFaces(slugs.get(l.id), from.share, host);
    if (l.kind !== 'bot') return directFaces(l.token, from.share, host);
    const bot = bots.get(l.id);
    return bot?.state === 'active' ? botFaces(bot.username, l.token, { isDefault: bot.linkId === l.id }) : [];
  };
  return new Map(rows.map((l) => [l.id, faces(l)]));
}

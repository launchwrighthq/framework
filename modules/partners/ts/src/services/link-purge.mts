// The purge of a link that nobody used. The foreign keys take the placement with its variants and the
// rows of campaigns, integrations, domains and bots along; the purge deletes the rows that have no
// key to the link. The partner keeps the code as used.
import type { Db } from '@launchwrighthq/db';
import type { LinkService } from '@launchwrighthq/referrals';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { botLinks, botReaders, landingEvents, landingHolds, landingPlacements, type LinkRow, links, partnerBots, partners, tagRows } from '../schema.mts';
import { partnerError } from './errors.mts';

export interface PurgeDeps {
  referrals: LinkService;
  /** True when a fact or a claim names the link. */
  hasHistory: (link: LinkRow, tx: Db) => Promise<boolean>;
}

/**
 * Deletes a link and every row of it in `tx`. The default link of a bot that is not deleted gives
 * 409 `partners.link.bot_default`: a bare launch of the bot counts for it. A link with a fact or a
 * claim gives 409 `partners.link.history`.
 */
export async function purgeLink(tx: Db, deps: PurgeDeps, link: LinkRow): Promise<void> {
  const [bot] = await tx
    .select({ id: partnerBots.id })
    .from(partnerBots)
    .where(and(eq(partnerBots.tenantId, link.tenantId), eq(partnerBots.linkId, link.id), ne(partnerBots.state, 'deleted')))
    .limit(1);
  if (bot !== undefined) throw partnerError(409, 'partners.link.bot_default', 'A bot uses this link as its default link. Delete the bot first.', { link: link.id, bot: bot.id });
  // A sign-up holds the referral link until it commits. This delete waits for it, so the check after it sees the claim.
  await deps.referrals.removePartnerLink(link.tenantId, link.id, { tx });
  if (await deps.hasHistory(link, tx)) throw partnerError(409, 'partners.link.history', 'Somebody used this link: delete it instead.', { link: link.id });
  await tx
    .update(partners)
    .set({ lastLinkCode: sql`greatest(${partners.lastLinkCode}, ${link.code})` })
    .where(and(eq(partners.tenantId, link.tenantId), eq(partners.id, link.partnerId)));
  await tx.update(partnerBots).set({ linkId: null }).where(and(eq(partnerBots.tenantId, link.tenantId), eq(partnerBots.linkId, link.id)));
  // The readers have an index on the bot and none on the link.
  await tx.update(botReaders).set({ linkId: null }).where(and(eq(botReaders.tenantId, link.tenantId), inArray(botReaders.botId, tx.select({ id: botLinks.botId }).from(botLinks).where(and(eq(botLinks.tenantId, link.tenantId), eq(botLinks.linkId, link.id)))), eq(botReaders.linkId, link.id)));
  await tx.delete(landingEvents).where(and(eq(landingEvents.tenantId, link.tenantId), eq(landingEvents.linkId, link.id)));
  // The holds have an index on the placement and none on the link.
  await tx.delete(landingHolds).where(and(eq(landingHolds.tenantId, link.tenantId), inArray(landingHolds.placementId, tx.select({ id: landingPlacements.id }).from(landingPlacements).where(and(eq(landingPlacements.tenantId, link.tenantId), eq(landingPlacements.linkId, link.id))))));
  await tx.delete(tagRows).where(and(eq(tagRows.tenantId, link.tenantId), eq(tagRows.kind, 'links'), eq(tagRows.rowId, link.id)));
  await tx.delete(links).where(and(eq(links.tenantId, link.tenantId), eq(links.id, link.id)));
}

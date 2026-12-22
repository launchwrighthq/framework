// The page address of a link outside a request: the page that a Meta or TikTok event names. It is
// the address that the partner sees for the web page or the landing page of the link.
import { DB } from '@launchwrighthq/db';
import type { Container } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { links } from '../schema.mts';
import { PARTNER_DOMAINS } from './domains-tokens.mts';
import { facesOfLinks } from './links-faces.mts';
import { shareOptionsOf } from './share-options.mts';

/** The page address of a link by its id. Null for a link with no web page, such as a bot link, and for an app with no web origin. */
export function linkPage(app: Container): (linkId: string, tenantId: string) => Promise<string | null> {
  return async (linkId, tenantId) => {
    const db = app.get(DB);
    const [link] = await db.select().from(links).where(and(eq(links.tenantId, tenantId), eq(links.id, linkId)));
    if (link === undefined || link.kind === 'bot') return null;
    const domains = app.has(PARTNER_DOMAINS) ? await app.get(PARTNER_DOMAINS).links.ofLinks([linkId]) : new Map();
    const faces = (await facesOfLinks(db, [link], { share: shareOptionsOf(app), domains, botsOf: () => Promise.resolve(new Map()) })).get(linkId) ?? [];
    return faces.find((f) => f.kind === 'web' || f.kind === 'landing')?.url ?? null;
  };
}

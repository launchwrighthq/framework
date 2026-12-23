// What `referrals` asks about a partner link: the parameter table, for the claim, and the item that
// the link opens, for the app of a visitor who arrived.
import { asTenant, type Db } from '@launchwrighthq/db';
import type { LinkDetailsReader, LinkRow as ReferralLink, NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq } from 'drizzle-orm';
import { landingPlacements, type LinkRow, links, type LinkTarget } from '../schema.mts';
import type { ContentTarget } from './registries.mts';

export class PartnerLinkDetails implements LinkDetailsReader {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { targets: NamedRegistry<ContentTarget> },
  ) {}

  async params(link: ReferralLink, opts: { tx?: Db } = {}): Promise<LinkRow['params'] | null> {
    return (await this.row(link, opts.tx))?.params ?? null;
  }

  /** A landing link opens the item of its page. An item that the product no longer has is no target. */
  async target(link: ReferralLink): Promise<LinkTarget | null> {
    const row = await this.row(link);
    const named = row === null ? null : row.kind === 'landing' ? await this.subject(row) : row.target;
    if (row === null || named === null) return null;
    const item = await asTenant(row.tenantId, async () => this.deps.targets.find(named.kind)?.describe({ db: this.db, tenantId: row.tenantId }, named.key));
    return item == null ? null : named;
  }

  private async row(link: ReferralLink, db: Db = this.db): Promise<LinkRow | null> {
    if (link.partnerLinkId === null) return null;
    const [row] = await db.select().from(links).where(and(eq(links.tenantId, link.tenantId), eq(links.id, link.partnerLinkId))).limit(1);
    return row ?? null;
  }

  private async subject(link: LinkRow): Promise<LinkTarget | null> {
    const [row] = await this.db.select({ subject: landingPlacements.subject }).from(landingPlacements).where(and(eq(landingPlacements.tenantId, link.tenantId), eq(landingPlacements.linkId, link.id))).limit(1);
    return row === undefined ? null : { kind: row.subject.kind, key: row.subject.key };
  }
}

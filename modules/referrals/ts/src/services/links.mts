// Links: the one permanent link of a user, and the partner links that another module makes.
import { and, eq } from 'drizzle-orm';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { links } from '../schema.mts';
import { mintToken } from './link-token.mts';

export type LinkRow = typeof links.$inferSelect;

/** A new token that meets a taken one is drawn again, at most this many times. */
const MINT_TRIES = 5;

export class LinkService {
  constructor(
    protected readonly db: Db,
    readonly prefix: string,
  ) {}

  /** The user link of `ownerId`, or undefined. It writes nothing, so a read route may call it. */
  async existing(tenantId: string, ownerId: string): Promise<LinkRow | undefined> {
    const [row] = await this.db
      .select()
      .from(links)
      .where(and(eq(links.tenantId, tenantId), eq(links.ownerId, ownerId), eq(links.kind, 'user')))
      .limit(1);
    return row;
  }

  /**
   * The user link of `ownerId`, made on the first call. Two calls that race get the same row:
   * the insert of the loser does nothing on the owner index, and the read after it finds the winner.
   */
  async getOrCreate(tenantId: string, ownerId: string, opts: WriteOptions = {}): Promise<LinkRow> {
    if (opts.tx) return withTx(this, opts.tx).getOrCreate(tenantId, ownerId);
    for (let attempt = 0; attempt < MINT_TRIES; attempt += 1) {
      const found = await this.existing(tenantId, ownerId);
      if (found !== undefined) return found;
      const [made] = await this.db.insert(links).values({ tenantId, token: mintToken(this.prefix), ownerId, kind: 'user' }).onConflictDoNothing().returning();
      if (made !== undefined) return made;
    }
    throw new LaunchwrightError('referrals.link.mint', `No user link for ${ownerId} after ${MINT_TRIES} tries.`, { context: { ownerId } });
  }

  /**
   * Makes a link of kind `partner` for the partner link `partnerLinkId` of another module. The
   * owner is the user that its claims name as the inviter. Each call makes a new token.
   */
  async createPartnerLink(tenantId: string, input: { ownerId: string; partnerLinkId: string }, opts: WriteOptions = {}): Promise<LinkRow> {
    if (opts.tx) return withTx(this, opts.tx).createPartnerLink(tenantId, input);
    for (let attempt = 0; attempt < MINT_TRIES; attempt += 1) {
      const [made] = await this.db
        .insert(links)
        .values({ tenantId, token: mintToken(this.prefix), ownerId: input.ownerId, kind: 'partner', partnerLinkId: input.partnerLinkId })
        .onConflictDoNothing()
        .returning();
      if (made !== undefined) return made;
    }
    throw new LaunchwrightError('referrals.link.mint', `No partner link for ${input.partnerLinkId} after ${MINT_TRIES} tries.`, { context: { partnerLinkId: input.partnerLinkId } });
  }

  /**
   * Deletes the link of kind `partner` of the partner link `partnerLinkId`, for a partner link
   * that its module deletes. Claims keep their token. Gives the count of deleted rows.
   */
  async removePartnerLink(tenantId: string, partnerLinkId: string, opts: WriteOptions = {}): Promise<number> {
    const db = opts.tx ?? this.db;
    const gone = await db
      .delete(links)
      .where(and(eq(links.tenantId, tenantId), eq(links.kind, 'partner'), eq(links.partnerLinkId, partnerLinkId)))
      .returning({ id: links.id });
    return gone.length;
  }

  /** The link of a token, or undefined. */
  async resolve(tenantId: string, token: string): Promise<LinkRow | undefined> {
    const [row] = await this.db
      .select()
      .from(links)
      .where(and(eq(links.tenantId, tenantId), eq(links.token, token)))
      .limit(1);
    return row;
  }
}

// Links: the one permanent link of a user, and the partner links that another module makes.
import { and, eq, isNull, sql } from 'drizzle-orm';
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

  /** The user link that `ownerId` shows, or undefined: a link of a closed account is not shown. It writes nothing, so a read route may call it. */
  async existing(tenantId: string, ownerId: string): Promise<LinkRow | undefined> {
    const [row] = await this.db
      .select()
      .from(links)
      .where(and(eq(links.tenantId, tenantId), eq(links.ownerId, ownerId), eq(links.kind, 'user'), isNull(links.foldedAt)))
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

  /** The link of a token, held until the transaction ends: a merge that moves the link waits. */
  async hold(tenantId: string, token: string, { tx }: { tx: Db }): Promise<LinkRow | undefined> {
    const [row] = await tx
      .select()
      .from(links)
      .where(and(eq(links.tenantId, tenantId), eq(links.token, token)))
      .limit(1)
      .for('share');
    return row;
  }

  /**
   * Gives `into` every link of `from`, so an address that is out names the kept account. The user
   * link of `from` becomes the shown one when `into` has none. Else it is marked as folded: it
   * still resolves, and `into` shows its own.
   */
  async moveOwner(tenantId: string, from: string, into: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.moveOwner(tenantId, from, into, { tx }));
    const tx = opts.tx;
    const shown = await withTx(this, tx).existing(tenantId, from);
    if (shown !== undefined) {
      // The insert takes the owner key of `into`, so a link that another replica makes now waits.
      const [free] = await tx.insert(links).values({ tenantId, token: mintToken(this.prefix), ownerId: into, kind: 'user' }).onConflictDoNothing().returning({ id: links.id });
      if (free !== undefined) await tx.delete(links).where(and(eq(links.tenantId, tenantId), eq(links.id, free.id)));
      else await tx.update(links).set({ foldedAt: sql`now()`, foldedFrom: from }).where(and(eq(links.tenantId, tenantId), eq(links.id, shown.id)));
    }
    await tx
      .update(links)
      .set({ ownerId: into })
      .where(and(eq(links.tenantId, tenantId), eq(links.ownerId, from)));
  }
}

// One-time link tokens.
// The kind is the boundary: a spend matches hash, kind, unspent and unexpired in one UPDATE, so two
// parallel spends never both win. A peek writes nothing and gives one answer for unknown, expired
// and spent tokens.
import { and, desc, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { type Db, deleteInChunks, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { linkTokens } from '../schema/index.mts';
import { randomToken, sha256Hex } from './crypto.mts';

export const LINK_TOKEN_KINDS = ['connect', 'web-login', 'pwa-claim', 'visitor-sign-in', 'app-link', 'password-reset', 'invite'] as const;
export type LinkTokenKind = (typeof LINK_TOKEN_KINDS)[number];

export type LinkTokenRow = typeof linkTokens.$inferSelect;

export interface NewLinkToken {
  tenantId: string;
  kind: LinkTokenKind;
  userId?: string;
  visitorId?: string;
  /** The session audience of the minting user. A handoff claim on another audience fails. */
  audience?: string;
  intent?: string;
  continuation?: Record<string, unknown>;
}

const TOKEN = /^[A-Za-z0-9_-]{32}$/;

export class LinkTokenService {
  constructor(
    protected readonly db: Db,
    protected readonly ttl: Record<LinkTokenKind, number>,
    protected readonly clock: Clock = systemClock,
  ) {}

  /** Makes a token and gives it once. Only its SHA-256 is stored. */
  async mint(input: NewLinkToken, tx: Db = this.db): Promise<{ token: string; row: LinkTokenRow }> {
    const token = randomToken(24);
    const now = this.clock.date();
    const [row] = await tx
      .insert(linkTokens)
      .values({
        tenantId: input.tenantId,
        tokenHash: sha256Hex(token),
        kind: input.kind,
        userId: input.userId ?? null,
        visitorId: input.visitorId ?? null,
        audience: input.audience ?? null,
        intent: input.intent ?? null,
        continuation: input.continuation ?? null,
        createdAt: now,
        expiresAt: new Date(now.getTime() + this.ttl[input.kind]),
      })
      .returning();
    return { token, row: row as LinkTokenRow };
  }

  /** The live token of `kind`, or null for an unknown, expired, spent or malformed one. It writes nothing. */
  async peek(tenantId: string, token: string, kind: LinkTokenKind | readonly LinkTokenKind[]): Promise<LinkTokenRow | null> {
    if (!TOKEN.test(token)) return null;
    const [row] = await this.db.select().from(linkTokens).where(this.live(tenantId, token, kind)).limit(1);
    return row ?? null;
  }

  /** Spends the token in one UPDATE. Gives the row, or null when it is not live. */
  async spend(tenantId: string, token: string, kind: LinkTokenKind | readonly LinkTokenKind[], tx: Db = this.db): Promise<LinkTokenRow | null> {
    if (!TOKEN.test(token)) return null;
    const [row] = await tx.update(linkTokens).set({ consumedAt: this.clock.date() }).where(this.live(tenantId, token, kind)).returning();
    return row ?? null;
  }

  private live(tenantId: string, token: string, kind: LinkTokenKind | readonly LinkTokenKind[]) {
    const kinds = typeof kind === 'string' ? [kind] : [...kind];
    return and(
      eq(linkTokens.tenantId, tenantId),
      eq(linkTokens.tokenHash, sha256Hex(token)),
      or(...kinds.map((k) => eq(linkTokens.kind, k))),
      isNull(linkTokens.consumedAt),
      gt(linkTokens.expiresAt, this.clock.date()),
    );
  }

  /** The live tokens of one kind in a tenant, newest first. The console lists invites with it. */
  list(tenantId: string, kind: LinkTokenKind): Promise<LinkTokenRow[]> {
    return this.db
      .select()
      .from(linkTokens)
      .where(and(eq(linkTokens.tenantId, tenantId), eq(linkTokens.kind, kind), isNull(linkTokens.consumedAt), gt(linkTokens.expiresAt, this.clock.date())))
      .orderBy(desc(linkTokens.createdAt));
  }

  /** Spends a live token by id, so it stops working. Gives false when it is not live. */
  async revoke(tenantId: string, id: string, kind: LinkTokenKind, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).revoke(tenantId, id, kind);
    const done = await this.db
      .update(linkTokens)
      .set({ consumedAt: this.clock.date() })
      .where(and(eq(linkTokens.tenantId, tenantId), eq(linkTokens.id, id), eq(linkTokens.kind, kind), isNull(linkTokens.consumedAt)))
      .returning({ id: linkTokens.id });
    return done.length === 1;
  }

  /** Spends every live token of a user of these kinds, for example the PWA claims at sign-out. */
  async revokeOf(tenantId: string, userId: string, kinds: readonly LinkTokenKind[], tx: Db = this.db): Promise<number> {
    const done = await tx
      .update(linkTokens)
      .set({ consumedAt: this.clock.date() })
      .where(and(eq(linkTokens.tenantId, tenantId), eq(linkTokens.userId, userId), or(...kinds.map((k) => eq(linkTokens.kind, k))), isNull(linkTokens.consumedAt)))
      .returning({ id: linkTokens.id });
    return done.length;
  }

  /** Deletes the tokens that expired before `before`. Gives the count. */
  async purge(before: Date, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).purge(before);
    return deleteInChunks(this.db, linkTokens, linkTokens.id, lt(linkTokens.expiresAt, before));
  }
}

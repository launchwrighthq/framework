// Console links: one-time sign-in links of a console kind. The token is 16 random bytes, base64url,
// and the table holds its SHA-256. A spend matches hash, console kind, unspent and unexpired in one
// UPDATE, so two parallel spends never both win.
import { and, eq, gt, isNull, type SQL } from 'drizzle-orm';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { consoleLinks } from '../schema/index.mts';
import type { ConsoleKindRegistry } from './console-kinds.mts';
import { randomToken, sha256Hex } from './crypto.mts';

export type ConsoleLinkRow = typeof consoleLinks.$inferSelect;

/** Counts one hit of `key` in a rate bucket. Over the rate it throws 429 `auth.rate.limited`. */
export type ConsoleLimit = (req: { tenantId: string; ip?: string }, bucket: string, rate: string, key: string) => Promise<void>;

export interface NewConsoleLink {
  tenantId: string;
  /** The console link kind. Its console kind and its life come from the registry. */
  kind: string;
  /** The user that the link signs in. */
  userId: string;
  principalId?: string;
  /** The operator who mints the link. A `loginAs` link kind needs it. */
  mintedBy?: string;
  /** More facts of the intent. */
  intent?: Record<string, unknown>;
  /** Counts one mint of this key, such as a chat id, in the `mint` rate of the console kind. */
  rateKey?: string;
}

export interface MintedConsoleLink {
  token: string;
  row: ConsoleLinkRow;
  /** `https://<host>/enter#t=<token>` when the console kind has a host. The fragment never reaches a server log. */
  url?: string;
}

/** The links that `revokeOf` spends: of one console kind, and of a user, a principal or both. */
export interface ConsoleLinkFilter {
  tenantId: string;
  consoleKind: string;
  userId?: string;
  principalId?: string;
}

const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** The bucket of a rate of a console kind, such as `console-partner.mint.key`. */
export function consoleBucket(kind: string, rate: 'enter' | 'mint'): string {
  return `console-${kind}.${rate}.${rate === 'enter' ? 'ip' : 'key'}`;
}

export class ConsoleLinkService {
  constructor(
    protected readonly db: Db,
    protected readonly kinds: ConsoleKindRegistry,
    protected readonly deps: { limit: ConsoleLimit; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Makes a link and gives its token once. An unknown link kind throws `auth.console-link.kind`,
   * and a `loginAs` link kind without `mintedBy` throws `auth.console-link.operator`.
   */
  async mint(input: NewConsoleLink, opts: WriteOptions = {}): Promise<MintedConsoleLink> {
    if (opts.tx) return withTx(this, opts.tx).mint(input);
    const found = this.kinds.linkKind(input.kind);
    if (found === undefined) {
      throw new LaunchwrightError('auth.console-link.kind', `No console kind accepts the link kind "${input.kind}"`, { context: { module: 'auth', link: input.kind } });
    }
    const { kind, link } = found;
    if (link.loginAs !== undefined && input.mintedBy === undefined) {
      throw new LaunchwrightError('auth.console-link.operator', `A "${input.kind}" link needs the operator who mints it`, { context: { module: 'auth', link: input.kind } });
    }
    if (input.rateKey !== undefined) await this.deps.limit({ tenantId: input.tenantId }, consoleBucket(kind.name, 'mint'), kind.rates.mint, input.rateKey);
    const token = randomToken(16);
    const now = this.now();
    const [row] = await this.db
      .insert(consoleLinks)
      .values({
        tenantId: input.tenantId,
        tokenHash: sha256Hex(token),
        kind: input.kind,
        consoleKind: kind.name,
        userId: input.userId,
        principalId: input.principalId ?? null,
        intent: { ...input.intent, ...(input.mintedBy !== undefined ? { mintedBy: input.mintedBy } : {}) },
        createdAt: now,
        expiresAt: new Date(now.getTime() + link.lifeMs),
      })
      .returning();
    return { token, row: row as ConsoleLinkRow, ...(kind.host !== undefined ? { url: `https://${kind.host}/enter#t=${token}` } : {}) };
  }

  /**
   * Spends a link of `consoleKind` in one UPDATE. Gives the row, or null for a malformed, unknown,
   * spent or expired token and for a link of another console kind or tenant.
   */
  async spend(consoleKind: string, token: string, opts: WriteOptions & { tenantId?: string | undefined } = {}): Promise<ConsoleLinkRow | null> {
    if (!TOKEN.test(token)) return null;
    const now = this.now();
    const where = and(
      eq(consoleLinks.tokenHash, sha256Hex(token)),
      eq(consoleLinks.consoleKind, consoleKind),
      opts.tenantId !== undefined ? eq(consoleLinks.tenantId, opts.tenantId) : undefined,
      isNull(consoleLinks.spentAt),
      gt(consoleLinks.expiresAt, now),
    );
    const [row] = await (opts.tx ?? this.db).update(consoleLinks).set({ spentAt: now }).where(where).returning();
    return row ?? null;
  }

  /** Spends every live link of the filter, so a link sent before an access removal stops working. Gives the count. */
  async revokeOf(filter: ConsoleLinkFilter, opts: WriteOptions = {}): Promise<number> {
    const done = await (opts.tx ?? this.db)
      .update(consoleLinks)
      .set({ spentAt: this.now() })
      .where(and(this.of(filter), isNull(consoleLinks.spentAt)))
      .returning({ id: consoleLinks.id });
    return done.length;
  }

  private of(filter: ConsoleLinkFilter): SQL {
    return and(
      eq(consoleLinks.tenantId, filter.tenantId),
      eq(consoleLinks.consoleKind, filter.consoleKind),
      filter.userId !== undefined ? eq(consoleLinks.userId, filter.userId) : undefined,
      filter.principalId !== undefined ? eq(consoleLinks.principalId, filter.principalId) : undefined,
    ) as SQL;
  }
}

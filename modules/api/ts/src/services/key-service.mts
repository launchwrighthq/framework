// The keys of one table and one format: mint, verify, rotate and revoke. The table keeps the SHA-256
// of a key, never the key. Who may hold a key, its scopes and its audit stay with the caller.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type AccountStatusReader, LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNull, lte, or, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { ApiConfig } from '../config.mts';
import { ALPHABET_CLASS, randomChars, sha256Hex } from './secrets.mts';

/** The format of keys: config `api.keys` without `touchSeconds` and `wwwAuthenticate`. */
export type KeyFormatConfig = Omit<ApiConfig['keys'], 'touchSeconds' | 'wwwAuthenticate'>;

const DEFAULT_FORMAT: KeyFormatConfig = { prefix: 'lw_', lookupLength: 12, separator: '', secretLength: 32, alphabet: 'base64url' };

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Makes and reads keys of one format. The stored `prefix` column is the prefix and the lookup part. */
export class KeyFormat {
  readonly pattern: RegExp;

  constructor(readonly cfg: KeyFormatConfig = DEFAULT_FORMAT) {
    const cls = ALPHABET_CLASS[cfg.alphabet];
    this.pattern = cfg.pattern !== undefined ? new RegExp(cfg.pattern) : new RegExp(`^(${escape(cfg.prefix)}${cls}{${cfg.lookupLength}})${escape(cfg.separator)}${cls}{${cfg.secretLength}}$`);
  }

  /** A new key and its stored lookup part. */
  generate(): { key: string; lookup: string } {
    const lookup = `${this.cfg.prefix}${randomChars(this.cfg.lookupLength, this.cfg.alphabet)}`;
    return { key: this.withSecret(lookup), lookup };
  }

  /** A key with a new secret for the stored lookup part, for a rotation. */
  withSecret(lookup: string): string {
    return `${lookup}${this.cfg.separator}${randomChars(this.cfg.secretLength, this.cfg.alphabet)}`;
  }

  /** The stored lookup part of a key, or undefined when the key does not match the format. */
  lookup(key: string): string | undefined {
    return this.pattern.exec(key)?.[1];
  }

  /** True when a bearer looks like a key of this format, so the key guard handles it. */
  owns(bearer: string): boolean {
    return bearer.startsWith(this.cfg.prefix);
  }
}

/** 403 `api.key.suspended`: the user of the key or token is blocked or deleted. */
export function suspended(): HttpError {
  return new HttpError(403, 'api.key.suspended', 'The account of this key or token is blocked or deleted');
}

/** 403 `api.key.tenant`: the key or token belongs to another tenant than the host. The message names no tenant. */
export function wrongTenant(): HttpError {
  return new HttpError(403, 'api.key.tenant', 'This key or token does not work on this host');
}

/** A table of keys. `hash` or `prefix` needs an index, since `verify` finds the row by both. */
export type KeyTable = PgTable & {
  id: AnyPgColumn;
  tenantId: AnyPgColumn;
  prefix: AnyPgColumn;
  hash: AnyPgColumn;
  lastUsedAt: AnyPgColumn;
  revokedAt: AnyPgColumn;
};

/** The fields that the service reads of a row. A table without `expiresAt` holds keys with no end. */
export interface KeyRow {
  id: string;
  tenantId: string;
  prefix: string;
  hash: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  expiresAt?: Date | null;
}

export interface KeyServiceOptions<R> {
  format: KeyFormat;
  /** The user id whose account the key acts as. */
  person: (row: R) => string;
  /** The state of user accounts (`ACCOUNTS` of the kernel). Absent: no account check. */
  accounts?: (() => AccountStatusReader | undefined) | undefined;
  /** `verify` writes `last_used_at` at most once in this time. Default: 60. */
  touchSeconds?: number;
  now?: () => Date;
}

/** A key, shown once, and its row. */
export interface MintedKey<R> {
  key: string;
  row: R;
}

const MINT_ATTEMPTS = 5;

export class KeyService<T extends KeyTable, R extends KeyRow & T['$inferSelect'] = KeyRow & T['$inferSelect']> {
  constructor(
    protected readonly db: Db,
    protected readonly table: T,
    protected readonly opts: KeyServiceOptions<R>,
  ) {}

  private now(): Date {
    return (this.opts.now ?? (() => systemClock.date()))();
  }

  private live(tenantId: string, where?: SQL): SQL | undefined {
    return and(eq(this.table.tenantId, tenantId), isNull(this.table.revokedAt), where);
  }

  /**
   * Inserts a row with a new key. `values` holds every other column of the row, `tenantId`
   * included. A clash on a unique column takes a new key; 5 clashes throw `api.key.create`.
   */
  async mint(values: Omit<T['$inferInsert'], 'prefix' | 'hash'>, opts: WriteOptions = {}): Promise<MintedKey<R>> {
    if (opts.tx) return withTx(this, opts.tx).mint(values);
    for (let attempt = 0; attempt < MINT_ATTEMPTS; attempt += 1) {
      const { key, lookup } = this.opts.format.generate();
      const [row] = (await this.db
        .insert(this.table as PgTable)
        .values({ ...values, prefix: lookup, hash: sha256Hex(key) } as never)
        .onConflictDoNothing()
        .returning()) as R[];
      if (row !== undefined) return { key, row };
    }
    throw new LaunchwrightError('api.key.create', `No free API key lookup part after ${MINT_ATTEMPTS} attempts.`);
  }

  /**
   * The row of a live key, or undefined for a malformed, unknown, revoked or expired key. The read
   * covers every tenant, because the key names its tenant. The key of a person whose account is not
   * active (blocked, deleted or merged into another) throws 403 `api.key.suspended`. With `tenantId`,
   * the tenant of the request host, the key of another tenant throws 403 `api.key.tenant`.
   */
  async verify(key: string, tenantId?: string): Promise<R | undefined> {
    const lookup = this.opts.format.lookup(key);
    if (lookup === undefined) return undefined;
    const hash = sha256Hex(key);
    const [row] = await this.rows(and(eq(this.table.prefix, lookup), eq(this.table.hash, hash)));
    if (row === undefined || !safeEqual(row.hash, hash)) return undefined;
    const now = this.now();
    if (row.revokedAt !== null || (row.expiresAt != null && row.expiresAt <= now)) return undefined;
    if (tenantId !== undefined && row.tenantId !== tenantId) throw wrongTenant();
    const accounts = this.opts.accounts?.();
    if (accounts !== undefined && (await accounts.status(row.tenantId, this.opts.person(row))) !== 'active') throw suspended();
    return this.touch(row, now);
  }

  /** The update names the old time, so two replicas that read one row write it once. */
  private async touch(row: R, now: Date): Promise<R> {
    const due = new Date(now.getTime() - (this.opts.touchSeconds ?? 60) * 1000);
    if (row.lastUsedAt !== null && row.lastUsedAt > due) return row;
    const { table } = this;
    await this.db
      .update(table as PgTable)
      .set({ lastUsedAt: now } as never)
      .where(and(eq(table.id, row.id), or(isNull(table.lastUsedAt), lte(table.lastUsedAt, due))));
    return { ...row, lastUsedAt: now };
  }

  /**
   * A new secret on the same row: the lookup part stays, and the old key stops at once. `change`
   * gets the row before the change; it gives more columns to set, or throws to refuse. Undefined
   * when the tenant has no live key with this id.
   */
  async rotate(tenantId: string, id: string, change: (row: R) => Partial<T['$inferInsert']> = () => ({}), opts: WriteOptions = {}): Promise<MintedKey<R> | undefined> {
    if (opts.tx) return withTx(this, opts.tx).rotate(tenantId, id, change);
    const where = this.live(tenantId, eq(this.table.id, id));
    const [found] = await this.rows(where);
    if (found === undefined) return undefined;
    const key = this.opts.format.withSecret(found.prefix);
    const [row] = await this.write({ ...change(found), hash: sha256Hex(key) }, where);
    return row === undefined ? undefined : { key, row };
  }

  /** Revokes the live keys of the tenant that match `where`, and sets the columns of `set` too. Gives their rows. */
  async revoke(tenantId: string, where: SQL, set: Partial<T['$inferInsert']> = {}, opts: WriteOptions = {}): Promise<R[]> {
    if (opts.tx) return withTx(this, opts.tx).revoke(tenantId, where, set);
    return this.write({ ...set, revokedAt: this.now() }, this.live(tenantId, where));
  }

  private async rows(where: SQL | undefined): Promise<R[]> {
    return (await this.db
      .select()
      .from(this.table as PgTable)
      .where(where)
      .limit(1)) as R[];
  }

  private async write(set: object, where: SQL | undefined): Promise<R[]> {
    return (await this.db
      .update(this.table as PgTable)
      .set(set as never)
      .where(where)
      .returning()) as R[];
  }
}

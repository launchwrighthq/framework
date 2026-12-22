// API keys with scopes. The table keeps the SHA-256 of a key, never the key.
import type { AccountStatusReader, Actor } from '@launchwrighthq/kernel';
import { bindRequestTenant, type Db, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type GuardResult, HttpError, type Middleware, type RouteEntry } from '@launchwrighthq/http';
import { type EventBus, LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { type RbacService, requestTenant } from '@launchwrighthq/rbac';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { ApiConfig } from '../config.mts';
import { keyCreated, type KeyChangedPayload, keyRevoked, keyRotated } from '../events.mts';
import { apiKeys } from '../schema.mts';
import { API_KEYS } from '../tokens.mts';
import type { ApiActor } from './actor.mts';
import { checkBadBearer, countBadBearer } from './bearer.mts';
import { apiSettings } from './endpoint.mts';
import { mappedErrors } from './errors.mts';
import { type ScopeAliases, scopeLeaf, scopesAllow, validScope } from './scopes.mts';
import { ALPHABET_CLASS, randomChars, sha256Hex } from './secrets.mts';

/** The default key: `lw_`, 12 lookup characters, 32 secret characters (base64url). */
export const API_KEY = /^lw_[A-Za-z0-9_-]{44}$/;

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

/** A key as lists show it. The key itself is never stored. */
export interface ApiKeyRecord {
  id: string;
  tenantId: string;
  userId: string;
  name: string;
  /** The stored lookup part: the prefix and the lookup characters. */
  prefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface NewApiKey {
  name: string;
  /** Permission leaves or their aliases. The creator must hold each one. */
  scopes: string[];
  expiresAt?: Date;
}

/** The options of `ApiKeyService` beyond the touch interval. */
export interface ApiKeyOptions {
  format?: KeyFormat;
  aliases?: ScopeAliases;
  /** `scopes`: a key that a key creates is bounded by that key alone; `rbac`: by the user's roles too. */
  authorize?: 'rbac' | 'scopes';
  /** The state of user accounts (`ACCOUNTS` of the kernel). Absent: no account check. */
  accounts?: () => AccountStatusReader | undefined;
  /** The bus that gets the key events of `events.mts` after each change commits. */
  events?: Pick<EventBus, 'emit'>;
}

type Row = typeof apiKeys.$inferSelect;

const keyPayload = (row: Row): KeyChangedPayload => ({ keyId: row.id, tenantId: row.tenantId, userId: row.userId, prefix: row.prefix, scopes: row.scopes });

function toRecord(row: Row): ApiKeyRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

/** 403 `api.key.suspended`: the user of the key or token is blocked or deleted. */
export function suspended(): HttpError {
  return new HttpError(403, 'api.key.suspended', 'The account of this key or token is blocked or deleted');
}

/** 403 `api.key.tenant`: the key or token belongs to another tenant than the host. The message names no tenant. */
export function wrongTenant(): HttpError {
  return new HttpError(403, 'api.key.tenant', 'This key or token does not work on this host');
}

/** Creates, verifies, lists, rotates and revokes API keys. */
export class ApiKeyService {
  readonly format: KeyFormat;

  constructor(
    protected readonly db: Db,
    protected readonly rbac: Pick<RbacService, 'can'>,
    protected readonly touchSeconds = 60,
    protected readonly now: () => Date = () => systemClock.date(),
    protected readonly opts: ApiKeyOptions = {},
  ) {
    this.format = opts.format ?? new KeyFormat();
  }

  /**
   * Creates a key for the actor in the actor's tenant. Gives the key once; it cannot be read back.
   * A scope that is not a leaf or an alias throws `api.key.scope`; a scope whose leaf the actor does
   * not hold throws `api.key.not-held`, under `authorize: 'scopes'` too.
   */
  async create(actor: Actor, input: NewApiKey, opts: WriteOptions = {}): Promise<{ key: string; record: ApiKeyRecord }> {
    if (opts.tx) return withTx(this, opts.tx).create(actor, input);
    const scopes = this.checkedScopes(input);
    await this.requireHeld(actor, scopes);
    return this.insert(actor, input.name, scopes, input.expiresAt ?? null);
  }

  /** The sorted unique scopes of a new key. Throws `api.key.name` or `api.key.scope`. */
  private checkedScopes(input: NewApiKey): string[] {
    if (input.name.trim() === '') throw new LaunchwrightError('api.key.name', 'An API key needs a name.');
    const scopes = [...new Set(input.scopes)].sort();
    for (const scope of scopes) {
      if (!validScope(scope, this.aliases)) throw new LaunchwrightError('api.key.scope', `Scope "${scope}" is not a permission leaf.`, { context: { scope } });
    }
    return scopes;
  }

  /** Throws `api.key.not-held` for the first scope whose leaf the actor does not hold in RBAC. */
  private async requireHeld(actor: Actor, scopes: readonly string[]): Promise<void> {
    for (const scope of scopes) {
      if (!(await this.rbac.can(actor, scopeLeaf(scope, this.aliases)))) {
        throw new LaunchwrightError('api.key.not-held', `The actor does not hold "${scope}", so a key cannot have it.`, { context: { scope } });
      }
    }
  }

  private get aliases(): ScopeAliases {
    return this.opts.aliases ?? {};
  }

  private async insert(actor: Actor, name: string, scopes: string[], expiresAt: Date | null, parentKeyId: string | null = null): Promise<{ key: string; record: ApiKeyRecord }> {
    // A clash of two lookup parts is rare, and the unique index refuses it. Try again with a new one.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { key, lookup } = this.format.generate();
      const [row] = await this.db
        .insert(apiKeys)
        .values(tenantScope(actor.tenantId).stamp({ userId: actor.userId, name, prefix: lookup, hash: sha256Hex(key), scopes, expiresAt, parentKeyId }))
        .onConflictDoNothing({ target: apiKeys.prefix })
        .returning();
      if (row === undefined) continue;
      await this.opts.events?.emit(keyCreated, keyPayload(row), { tx: this.db });
      return { key, record: toRecord(row) };
    }
    throw new LaunchwrightError('api.key.create', 'No free API key lookup part after 5 attempts.');
  }

  /**
   * The record of a live key, or undefined for a malformed, unknown, revoked or expired key. The
   * lookup reads every tenant, because the key names its tenant. The key of a blocked or deleted
   * user throws 403 `api.key.suspended`. With `tenantId`, the tenant of the request host, the key of
   * another tenant throws 403 `api.key.tenant`. Writes `last_used_at` at most once per `touchSeconds`.
   */
  async verify(key: string, tenantId?: string): Promise<ApiKeyRecord | undefined> {
    const lookup = this.format.lookup(key);
    if (lookup === undefined) return undefined;
    const [row] = await this.db.select().from(apiKeys).where(eq(apiKeys.prefix, lookup)).limit(1);
    if (row === undefined || !safeEqual(row.hash, sha256Hex(key))) return undefined;
    const now = this.now();
    if (row.revokedAt !== null || (row.expiresAt !== null && row.expiresAt <= now)) return undefined;
    if (tenantId !== undefined && row.tenantId !== tenantId) throw wrongTenant();
    const accounts = this.opts.accounts?.();
    if (accounts !== undefined && (await accounts.status(row.tenantId, row.userId)) !== 'active') throw suspended();
    if (row.lastUsedAt === null || now.getTime() - row.lastUsedAt.getTime() >= this.touchSeconds * 1000) {
      await this.db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.id));
      row.lastUsedAt = now;
    }
    return toRecord(row);
  }

  /** The keys of a tenant, newest first. `userId` narrows to one user. */
  async list(tenantId: string, userId?: string): Promise<ApiKeyRecord[]> {
    const where = scopedQuery(this.db, apiKeys, tenantScope(tenantId)).where(...(userId === undefined ? [] : [eq(apiKeys.userId, userId)]));
    const rows: Row[] = await this.db.select().from(apiKeys).where(where).orderBy(desc(apiKeys.createdAt));
    return rows.map(toRecord);
  }

  /** Revokes a key of the tenant. Returns false when the tenant has no live key with this id. */
  async revoke(tenantId: string, id: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).revoke(tenantId, id);
    const [row] = await scopedQuery(this.db, apiKeys, tenantScope(tenantId)).update({ revokedAt: this.now() }, and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)));
    if (row === undefined) return false;
    await this.opts.events?.emit(keyRevoked, keyPayload(row), { tx: this.db });
    return true;
  }

  /**
   * A new secret on the same row: the name, the scopes and the lookup part stay, and the old key
   * stops at once. Gives the new key once. Undefined when the tenant has no live key with this id.
   */
  async rotate(tenantId: string, id: string, opts: { expiresBy?: Date | null } & WriteOptions = {}): Promise<{ key: string; record: ApiKeyRecord } | undefined> {
    if (opts.tx) return withTx(this, opts.tx).rotate(tenantId, id, { ...opts, tx: undefined });
    const scoped = scopedQuery(this.db, apiKeys, tenantScope(tenantId));
    const found = await scoped.first(eq(apiKeys.id, id), isNull(apiKeys.revokedAt));
    if (found === undefined) return undefined;
    const key = this.format.withSecret(found.prefix);
    const expiresAt = opts.expiresBy === undefined ? found.expiresAt : earlier(found.expiresAt, opts.expiresBy);
    const [row] = await scoped.update({ hash: sha256Hex(key), expiresAt }, eq(apiKeys.id, id), isNull(apiKeys.revokedAt));
    if (row === undefined) return undefined;
    await this.opts.events?.emit(keyRotated, keyPayload(row), { tx: this.db });
    return { key, record: toRecord(row) };
  }

  // Key management by a key. A key may manage only keys of its own user that are no stronger
  // than itself. A session or an OAuth grant may not: a key it made would outlive a sign-out or
  // the revoke of the grant.

  /** The keys of the caller's user, with `current` on the key that makes the call. */
  async listFor(caller: ApiActor): Promise<Array<ApiKeyRecord & { current: boolean }>> {
    const keyId = requireKeyCaller(caller);
    return (await this.list(caller.tenantId, caller.userId)).map((k) => ({ ...k, current: k.id === keyId }));
  }

  /**
   * A new key whose scopes are a subset of the caller's, compared by leaf. 403 `api.key.not-held`
   * names the missing scopes. The new key ends no later than the caller: it gets the caller's
   * expiry by default, and a later `expiresAt` gives 400 `api.key.expiry`. Under
   * `authorize: 'scopes'` the caller key bounds the new key; else the user must also hold each leaf.
   */
  async createFor(caller: ApiActor, input: NewApiKey, opts: WriteOptions = {}): Promise<{ key: string; record: ApiKeyRecord }> {
    if (opts.tx) return withTx(this, opts.tx).createFor(caller, input);
    const keyId = requireKeyCaller(caller);
    const held = caller.scopes ?? [];
    const missing = [...new Set(input.scopes.filter((s) => !scopesAllow(held, scopeLeaf(s, this.aliases), this.aliases)))];
    if (missing.length > 0) throw new HttpError(403, 'api.key.not-held', `This key does not hold ${missing.join(', ')}`);
    const expiresAt = childExpiry(await this.expiryOf(keyId), input.expiresAt);
    try {
      const scopes = this.checkedScopes(input);
      if (this.opts.authorize !== 'scopes') await this.requireHeld(caller, scopes);
      return await this.insert(caller, input.name, scopes, expiresAt, keyId);
    } catch (err) {
      if (err instanceof LaunchwrightError && (err.code === 'api.key.scope' || err.code === 'api.key.name')) throw new HttpError(400, err.code, err.message, { cause: err });
      if (err instanceof LaunchwrightError && err.code === 'api.key.not-held') throw new HttpError(403, err.code, err.message, { cause: err });
      throw err;
    }
  }

  /**
   * Rotates the caller key itself or a key that the caller key created, when it is no stronger than
   * the caller. Another key of the user gives 403 `api.key.not-child`. The new secret ends no later
   * than the caller key, so a short-lived key cannot get a lasting credential.
   */
  async rotateFor(caller: ApiActor, id: string): Promise<{ key: string; record: ApiKeyRecord }> {
    const keyId = requireKeyCaller(caller);
    const target = await this.requireWeaker(caller, id);
    if (target.id !== keyId && target.parentKeyId !== keyId) throw new HttpError(403, 'api.key.not-child', 'This key may rotate only itself or a key it created');
    const rotated = await this.rotate(caller.tenantId, id, { expiresBy: await this.expiryOf(keyId) });
    if (rotated === undefined) throw notFound();
    return rotated;
  }

  /** Revokes a key of the caller's user that is no stronger than the caller, itself included. */
  async revokeFor(caller: ApiActor, id: string): Promise<ApiKeyRecord> {
    await this.requireWeaker(caller, id);
    if (!(await this.revoke(caller.tenantId, id))) throw notFound();
    const [row] = await this.db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1);
    if (row === undefined) throw notFound();
    return toRecord(row);
  }

  /** 404 for a key of another user or a revoked one; 403 `api.key.not-held` for a key with a scope the caller lacks. */
  private async requireWeaker(caller: ApiActor, id: string): Promise<Row> {
    requireKeyCaller(caller);
    const row = await scopedQuery(this.db, apiKeys, tenantScope(caller.tenantId)).first(eq(apiKeys.id, id), eq(apiKeys.userId, caller.userId), isNull(apiKeys.revokedAt));
    if (row === undefined) throw notFound();
    const held = caller.scopes ?? [];
    if (!row.scopes.every((s) => scopesAllow(held, scopeLeaf(s, this.aliases), this.aliases))) throw new HttpError(403, 'api.key.not-held', 'That key holds a scope this key does not');
    return row;
  }

  /** The expiry of the caller key. 401 `api.key.invalid` when the row is gone. */
  private async expiryOf(keyId: string): Promise<Date | null> {
    const [row] = await this.db.select({ expiresAt: apiKeys.expiresAt }).from(apiKeys).where(eq(apiKeys.id, keyId)).limit(1);
    if (row === undefined) throw new HttpError(401, 'api.key.invalid', 'The API key is not valid, revoked or expired');
    return row.expiresAt;
  }
}

/** The expiry of a key that a key creates: the parent's by default, never later than it. */
function childExpiry(parent: Date | null, asked: Date | undefined): Date | null {
  if (asked === undefined) return parent;
  if (parent !== null && asked.getTime() > parent.getTime()) {
    throw new HttpError(400, 'api.key.expiry', `A new key must expire by ${parent.toISOString()}, the expiry of this key`);
  }
  return asked;
}

/** The earlier of two expiries. NULL never expires. */
function earlier(a: Date | null, b: Date | null): Date | null {
  if (a === null) return b;
  if (b === null) return a;
  return a.getTime() <= b.getTime() ? a : b;
}

function notFound(): HttpError {
  return new HttpError(404, 'api.key.not-found', 'No such API key');
}

/** The key id of a key caller. Any other caller: 403 `api.key.caller`. */
function requireKeyCaller(caller: ApiActor): string {
  if (typeof caller.keyId !== 'string' || caller.via !== 'api-key') throw new HttpError(403, 'api.key.caller', 'Only an API key manages API keys');
  return caller.keyId;
}

/** The bearer token of `Authorization`, or undefined. */
export function bearerOf(req: Request): string | undefined {
  return /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('authorization') ?? '')?.[1];
}

/** The actor of a key record. `scopeLeaves` holds each scope through `aliases`, for a forward route. */
export function keyActor(record: ApiKeyRecord, via: ApiActor['via'] = 'api-key', aliases: ScopeAliases = {}): ApiActor {
  const scopeLeaves = record.scopes.map((s) => scopeLeaf(s, aliases));
  return { id: record.userId, userId: record.userId, tenantId: record.tenantId, via, scopes: record.scopes, scopeLeaves, keyId: record.id };
}

/**
 * The guard of `auth: 'api-key'` (bound in `HTTP_GUARDS`). With a bearer in the key format, it
 * verifies the key, sets `ctx.actor` with `via: 'api-key'` and makes its tenant the tenant of the
 * request. A bad key gives 401 `api.key.invalid`; the key of a blocked or deleted user gives 403
 * `api.key.suspended`, and the key of another tenant than the one of the request host gives 403
 * `api.key.tenant`.
 * Without a key: 401 `api.key.missing` when `api-key` is the only auth method of the route; else the
 * request goes on to the other guards. Config `api.badBearer` limits failed keys per address.
 * Config `api.keys.wwwAuthenticate: false` leaves out the `WWW-Authenticate` header of each 401.
 */
export function apiKeyGuard(route: RouteEntry): GuardResult | undefined {
  if (!route.auth?.includes('api-key')) return undefined;
  const only = route.auth.every((a) => a === 'api-key');
  const middleware: Middleware = async (ctx, next) => {
    if (ctx.actor !== undefined) return next();
    const cfg = apiSettings(ctx.container);
    const keys = ctx.get(API_KEYS);
    const bearer = bearerOf(ctx.req);
    const challenge = (value: string): Record<string, string> => (cfg.keys.wwwAuthenticate ? { 'www-authenticate': value } : {});
    if (bearer === undefined || !keys.format.owns(bearer)) {
      if (!only) return next();
      const missing = await mappedErrors<never>(ctx, cfg, () => {
        throw new HttpError(401, 'api.key.missing', `Send an API key: Authorization: Bearer ${keys.format.cfg.prefix}...`, { headers: challenge('Bearer') });
      });
      return missing;
    }
    const failed = await mappedErrors<undefined>(ctx, cfg, async () => {
      await checkBadBearer(ctx, cfg.badBearer);
      const found = await keys.verify(bearer, requestTenant(ctx));
      if (found === undefined) {
        await countBadBearer(ctx, cfg.badBearer);
        throw new HttpError(401, 'api.key.invalid', 'The API key is not valid, revoked or expired', { headers: challenge('Bearer error="invalid_token"') });
      }
      ctx.actor = keyActor(found, 'api-key', cfg.scopes.aliases);
      bindRequestTenant(ctx.container, found.tenantId);
      return undefined;
    });
    return failed ?? next();
  };
  return { middleware, enforces: ['auth'] };
}

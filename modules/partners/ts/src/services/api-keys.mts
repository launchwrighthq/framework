// The API keys of a partner: at most 10 live keys, each `read` or `write`. A key acts with the live
// leaves of the person who made it, and the door of the partner API reads them on each call. The
// table keeps the SHA-256 of a key, so a key shows once, at its create or its rotation.
import { randomBytes } from 'node:crypto';
import { sha256Hex, wrongTenant } from '@launchwrighthq/api';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { and, count, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { type ApiKeyAccess, partnerApiKeys, type PartnerApiKeyRow, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { lockPartner } from './links-rules.mts';

/** The most live keys of one partner. */
export const API_KEYS_MAX = 10;
/** The text before the 32 random bytes of a key. */
export const API_KEY_PREFIX = 'lwp_';
export const API_KEY_NAME_MAX = 60;

const KEY = /^lwp_[A-Za-z0-9_-]{43}$/;
const SHOWN = 12;
const TOUCH_MS = 60_000;

export interface ApiKeyDeps {
  audit: () => AuditLog;
  clock?: Clock;
}

/** Who writes a key: the actor of the audit and the person the key acts as. */
export interface KeyWriter {
  actor: Actor;
  personId: string;
  /** The owner and an operator rotate any key; a member only its own. */
  any: boolean;
}

const newKey = (): string => `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;

/** The key fields that the audit keeps: never the key or its hash. */
const audited = (row: PartnerApiKeyRow): Record<string, unknown> => ({ name: row.name, access: row.access, prefix: row.prefix, createdBy: row.createdBy });

export class PartnerApiKeyService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: ApiKeyDeps,
  ) {}

  private now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The live keys of a partner, the newest first. */
  list(partner: PartnerRow): Promise<PartnerApiKeyRow[]> {
    return this.db
      .select()
      .from(partnerApiKeys)
      .where(and(eq(partnerApiKeys.partnerId, partner.id), isNull(partnerApiKeys.revokedAt)))
      .orderBy(desc(partnerApiKeys.createdAt));
  }

  /** A new key, shown once. The 11th live key gives 409 `partners.api.key.cap`; a bad name gives 400. */
  async create(partner: PartnerRow, input: { name: string; access: ApiKeyAccess }, by: KeyWriter): Promise<{ key: string; row: PartnerApiKeyRow }> {
    const name = checkName(input.name);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const [live] = await tx
        .select({ n: count() })
        .from(partnerApiKeys)
        .where(and(eq(partnerApiKeys.partnerId, partner.id), isNull(partnerApiKeys.revokedAt)));
      if ((live?.n ?? 0) >= API_KEYS_MAX) throw partnerError(409, 'partners.api.key.cap', `A partner holds at most ${API_KEYS_MAX} live API keys.`, { max: API_KEYS_MAX });
      const key = newKey();
      const [row] = await tx
        .insert(partnerApiKeys)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, createdBy: by.personId, name, access: input.access, prefix: key.slice(0, SHOWN), hash: sha256Hex(key) })
        .returning();
      const made = row as PartnerApiKeyRow;
      await this.audit(tx, by.actor, 'partners.api_key.create', partner, made, null, audited(made));
      return { key, row: made };
    });
  }

  /** A new key on the same row: the old key stops at once. A member rotates only its own key (403). */
  async rotate(partner: PartnerRow, id: string, by: KeyWriter): Promise<{ key: string; row: PartnerApiKeyRow }> {
    return this.db.transaction(async (tx) => {
      const before = await this.liveRow(tx, partner, id);
      if (!by.any && before.createdBy !== by.personId) throw partnerError(403, 'partners.api.key.not_yours', 'Only the person who made a key rotates it.', { key: id });
      const key = newKey();
      const [row] = await tx
        .update(partnerApiKeys)
        .set({ prefix: key.slice(0, SHOWN), hash: sha256Hex(key), lastUsedAt: null })
        .where(and(eq(partnerApiKeys.id, id), isNull(partnerApiKeys.revokedAt)))
        .returning();
      const after = row as PartnerApiKeyRow;
      await this.audit(tx, by.actor, 'partners.api_key.rotate', partner, after, { prefix: before.prefix }, audited(after));
      return { key, row: after };
    });
  }

  /** Stops one live key. An unknown or revoked key gives 404. */
  async revoke(partner: PartnerRow, id: string, by: { actor: Actor }): Promise<PartnerApiKeyRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(partnerApiKeys)
        .set({ revokedAt: this.now(), revokedBy: by.actor.userId })
        .where(and(eq(partnerApiKeys.id, id), eq(partnerApiKeys.partnerId, partner.id), isNull(partnerApiKeys.revokedAt)))
        .returning();
      if (row === undefined) throw unknownKey(id);
      await this.audit(tx, by.actor, 'partners.api_key.revoke', partner, row, audited(row), null);
      return row;
    });
  }

  /**
   * Revokes the live keys that `userId` made under a partner, or every live key of the partner
   * when `userId` is null. It runs in the transaction of an access loss. Gives the count.
   */
  async revokeOf(tx: Db, partnerId: string, userId: string | null, actor: Actor): Promise<number> {
    const rows = await tx
      .update(partnerApiKeys)
      .set({ revokedAt: this.now(), revokedBy: actor.userId })
      .where(and(eq(partnerApiKeys.partnerId, partnerId), isNull(partnerApiKeys.revokedAt), userId === null ? undefined : eq(partnerApiKeys.createdBy, userId)))
      .returning({ id: partnerApiKeys.id });
    return rows.length;
  }

  /**
   * The row of a live key, or undefined for a malformed, unknown or revoked key. The lookup reads
   * every tenant, because a key names its partner. A key of another tenant than `tenantId` throws 403
   * `api.key.tenant`. Writes `last_used_at` at most once a minute.
   */
  async verify(key: string, tenantId?: string): Promise<PartnerApiKeyRow | undefined> {
    if (!KEY.test(key)) return undefined;
    const hash = sha256Hex(key);
    const [row] = await this.db.select().from(partnerApiKeys).where(eq(partnerApiKeys.hash, hash)).limit(1);
    if (row === undefined || !safeEqual(row.hash, hash) || row.revokedAt !== null) return undefined;
    if (tenantId !== undefined && row.tenantId !== tenantId) throw wrongTenant();
    const now = this.now();
    if (row.lastUsedAt === null || now.getTime() - row.lastUsedAt.getTime() >= TOUCH_MS) {
      await this.db
        .update(partnerApiKeys)
        .set({ lastUsedAt: now })
        .where(and(eq(partnerApiKeys.id, row.id), or(isNull(partnerApiKeys.lastUsedAt), lt(partnerApiKeys.lastUsedAt, new Date(now.getTime() - TOUCH_MS)))));
    }
    return row;
  }

  private async liveRow(tx: Db, partner: PartnerRow, id: string): Promise<PartnerApiKeyRow> {
    const [row] = await tx
      .select()
      .from(partnerApiKeys)
      .where(and(eq(partnerApiKeys.id, id), eq(partnerApiKeys.partnerId, partner.id), isNull(partnerApiKeys.revokedAt)))
      .for('update');
    if (row === undefined) throw unknownKey(id);
    return row;
  }

  private async audit(tx: Db, actor: Actor, action: string, partner: PartnerRow, row: PartnerApiKeyRow, before: unknown, after: unknown): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.api_key', entityId: row.id, before, after, tenantId: partner.tenantId, meta: { partnerId: partner.id, slug: partner.slug } }, { tx });
  }
}

function checkName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > API_KEY_NAME_MAX) throw partnerError(400, 'partners.api.key.name', `A key name has 1 to ${API_KEY_NAME_MAX} characters.`, { field: 'name' });
  return name;
}

const unknownKey = (id: string) => partnerError(404, 'partners.api.key.unknown', `No live API key ${id}.`, { key: id });

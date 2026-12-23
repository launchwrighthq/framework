// The API keys of a partner: at most 10 live keys, each `read` or `write`. A key acts with the live
// leaves of the person who made it, and the door of the partner API reads them on each call. The key
// service of `api` makes, checks, rotates and revokes the keys; this file adds the cap, the names,
// the rule of who rotates a key and the audit.
import { KeyFormat, KeyService } from '@launchwrighthq/api';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type AccountStatusReader, type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { type ApiKeyAccess, partnerApiKeys, type PartnerApiKeyRow, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { lockPartner } from './links-rules.mts';

/** The most live keys of one partner. */
export const API_KEYS_MAX = 10;
/** The text before the 43 random characters of a key. */
export const API_KEY_PREFIX = 'lwp_';
export const API_KEY_NAME_MAX = 60;

/** The first 8 random characters show in the key list and find the row. The 35 after them are the secret. */
const FORMAT = new KeyFormat({ prefix: API_KEY_PREFIX, lookupLength: 8, separator: '', secretLength: 35, alphabet: 'base64url' });

export interface ApiKeyDeps {
  audit: () => AuditLog;
  /** The state of user accounts. The key of a person who is not active gives 403. */
  accounts: () => AccountStatusReader | undefined;
  clock?: Clock;
}

/** Who writes a key: the actor of the audit and the person the key acts as. */
export interface KeyWriter {
  actor: Actor;
  personId: string;
  /** The owner and an operator rotate any key; a member only its own. */
  any: boolean;
}

/** The key fields that the audit keeps: never the key or its hash. */
const audited = (row: PartnerApiKeyRow): Record<string, unknown> => ({ name: row.name, access: row.access, prefix: row.prefix, createdBy: row.createdBy });

export class PartnerApiKeyService {
  private readonly keys: KeyService<typeof partnerApiKeys, PartnerApiKeyRow>;

  constructor(
    protected readonly db: Db,
    protected readonly deps: ApiKeyDeps,
  ) {
    this.keys = new KeyService(db, partnerApiKeys, {
      format: FORMAT,
      person: (row) => row.createdBy,
      accounts: deps.accounts,
      now: () => (deps.clock ?? systemClock).date(),
    });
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
      const made = await this.keys.mint({ tenantId: partner.tenantId, partnerId: partner.id, createdBy: by.personId, name, access: input.access }, { tx });
      await this.audit(tx, by.actor, 'partners.api_key.create', partner, made.row, null, audited(made.row));
      return made;
    });
  }

  /** A new secret on the same row: the old key stops at once. A member rotates only its own key (403). */
  async rotate(partner: PartnerRow, id: string, by: KeyWriter): Promise<{ key: string; row: PartnerApiKeyRow }> {
    return this.db.transaction(async (tx) => {
      const made = await this.keys.rotate(
        partner.tenantId,
        id,
        (row) => {
          if (row.partnerId !== partner.id) throw unknownKey(id);
          if (!by.any && row.createdBy !== by.personId) throw partnerError(403, 'partners.api.key.not_yours', 'Only the person who made a key rotates it.', { key: id });
          return { lastUsedAt: null };
        },
        { tx },
      );
      if (made === undefined) throw unknownKey(id);
      await this.audit(tx, by.actor, 'partners.api_key.rotate', partner, made.row, null, audited(made.row));
      return made;
    });
  }

  /** Stops one live key. An unknown or revoked key gives 404. */
  async revoke(partner: PartnerRow, id: string, by: { actor: Actor }): Promise<PartnerApiKeyRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await this.keys.revoke(partner.tenantId, and(eq(partnerApiKeys.id, id), eq(partnerApiKeys.partnerId, partner.id))!, { revokedBy: by.actor.userId }, { tx });
      if (row === undefined) throw unknownKey(id);
      await this.audit(tx, by.actor, 'partners.api_key.revoke', partner, row, audited(row), null);
      return row;
    });
  }

  /**
   * Revokes the live keys that `userId` made under a partner, or every live key of the partner
   * when `userId` is null. It runs in the transaction of an access loss. Gives the count.
   */
  async revokeOf(tx: Db, partner: Pick<PartnerRow, 'id' | 'tenantId'>, userId: string | null, actor: Actor): Promise<number> {
    const ofPartner = eq(partnerApiKeys.partnerId, partner.id);
    const rows = await this.keys.revoke(partner.tenantId, userId === null ? ofPartner : and(ofPartner, eq(partnerApiKeys.createdBy, userId))!, { revokedBy: actor.userId }, { tx });
    return rows.length;
  }

  /**
   * The row of a live key, or undefined for a malformed, unknown or revoked key. The key of a
   * person whose account is blocked, deleted or merged gives 403 `api.key.suspended`. A key of another
   * tenant than `tenantId` gives 403 `api.key.tenant`.
   */
  verify(key: string, tenantId?: string): Promise<PartnerApiKeyRow | undefined> {
    return this.keys.verify(key, tenantId);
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

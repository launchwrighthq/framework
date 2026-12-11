// The LoRA catalog on the `lora_loras` table: register, review, list, get.
import { type Db, pageWindow, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, type EventBus, type EventDef, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { RbacService } from '@launchwrighthq/rbac';
import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { DEFAULT_LIMIT, type LoraConfig, VERSION_ATTEMPTS } from '../config.mts';
import { type LoraChangedPayload, loraRegistered, loraReviewed } from '../events.mts';
import { loras } from '../schema.mts';
import type { Actor, LoraCatalog, LoraDecision, LoraEntry, LoraFilter, LoraOwnerKind, LoraReviewStatus, RegisterLoraInput } from './types.mts';

/** The tenant id of the system LoRAs: the max UUID. Every tenant reads these rows. */
export const SYSTEM_TENANT_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
/** The `owner_id` and `created_by` of a system row. */
export const SYSTEM_OWNER = 'system';

export const OWNER_KINDS: readonly LoraOwnerKind[] = ['system', 'tenant', 'user'];
export const REVIEW_STATUSES: readonly LoraReviewStatus[] = ['pending', 'approved', 'rejected'];
const DECISIONS: readonly LoraDecision[] = ['approved', 'rejected'];

/** A LoRA name and a base-model key. */
export const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The services that the catalog uses. The provider passes getters, so each one resolves on first use. */
export interface LoraDeps {
  readonly db: Db;
  readonly rbac: RbacService;
  /** The time source of `reviewedAt`. Without it, the system clock. */
  readonly clock?: Clock;
  /** The bus that gets the events of `events.mts` after each change. */
  readonly events?: Pick<EventBus, 'emit'> | undefined;
}

type Row = typeof loras.$inferSelect;

function toEntry(row: Row): LoraEntry {
  return { ...row, ownerKind: row.ownerKind as LoraOwnerKind, reviewStatus: row.reviewStatus as LoraReviewStatus };
}

function invalid(field: string, message: string, value?: unknown): LaunchwrightError {
  return new LaunchwrightError('lora.register.invalid', message, { context: { field, ...(value === undefined ? {} : { value }) } });
}

/** A unique violation (23505) from pg or PGlite, also when Drizzle wraps it. */
function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

function checkInput(input: RegisterLoraInput): void {
  if (!input.owner || !OWNER_KINDS.includes(input.owner.kind)) {
    throw invalid('owner.kind', `A LoRA owner kind is one of ${OWNER_KINDS.join(', ')}.`, input.owner?.kind);
  }
  if (typeof input.name !== 'string' || !SLUG.test(input.name)) throw invalid('name', `A LoRA name matches ${SLUG.source}.`, input.name);
  if (typeof input.baseModel !== 'string' || !SLUG.test(input.baseModel)) {
    throw invalid('baseModel', `A base-model key matches ${SLUG.source}.`, input.baseModel);
  }
  if (input.version !== undefined && (!Number.isInteger(input.version) || input.version < 1)) {
    throw invalid('version', 'A LoRA version is an integer of 1 or more.', input.version);
  }
  if (typeof input.sha256 !== 'string' || !SHA256.test(input.sha256)) throw invalid('sha256', 'A sha256 has 64 lower-case hex digits.', input.sha256);
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1) throw invalid('sizeBytes', 'A LoRA size is an integer of 1 byte or more.', input.sizeBytes);
  if (typeof input.storageKey !== 'string' || input.storageKey.length === 0) throw invalid('storageKey', 'A LoRA needs a storage key.');
  const words = input.triggerWords ?? [];
  if (!Array.isArray(words) || words.some((w) => typeof w !== 'string' || w.trim().length === 0)) {
    throw invalid('triggerWords', 'Trigger words are non-empty strings.');
  }
}

/** The `LoraCatalog` on a `Db`. `loraProvider` binds it under `LORA`. */
export class LoraService implements LoraCatalog {
  constructor(
    protected readonly deps: LoraDeps,
    /** Section `lora`. An absent `defaultLimit` or `versionAttempts` takes the default of its key. */
    protected readonly cfg: Pick<LoraConfig, 'maxLimit'> & Partial<Pick<LoraConfig, 'defaultLimit' | 'versionAttempts'>> = { maxLimit: 200 },
  ) {}

  async register(actor: Actor, input: RegisterLoraInput, opts: WriteOptions = {}): Promise<LoraEntry> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').register(actor, input);
    checkInput(input);
    const owner = input.owner;
    const tenantId = owner.kind === 'system' ? SYSTEM_TENANT_ID : actor.tenantId;
    const ownerId = owner.kind === 'system' ? SYSTEM_OWNER : owner.kind === 'tenant' ? actor.tenantId : (owner.userId ?? actor.userId);
    if (ownerId.length === 0) throw invalid('owner.userId', 'A user LoRA needs a user id.');
    await this.authorize(actor, 'lora.write', tenantId);
    const same = and(eq(loras.tenantId, tenantId), eq(loras.ownerKind, owner.kind), eq(loras.ownerId, ownerId), eq(loras.name, input.name));
    const values = {
      ownerKind: owner.kind,
      ownerId,
      name: input.name,
      baseModel: input.baseModel,
      triggerWords: [...(input.triggerWords ?? [])],
      sha256: input.sha256,
      sizeBytes: input.sizeBytes,
      storageKey: input.storageKey,
      trainer: input.trainer ?? null,
      meta: input.meta ?? null,
      reviewStatus: 'pending',
      createdBy: owner.kind === 'system' && actor.via === 'system' ? SYSTEM_OWNER : actor.userId,
    };
    const attempts = input.version === undefined ? (this.cfg.versionAttempts ?? VERSION_ATTEMPTS) : 1;
    for (let attempt = 1; ; attempt += 1) {
      const version = input.version ?? sql<number>`(select coalesce(max(${loras.version}), 0) + 1 from ${loras} where ${same})`;
      try {
        // One transaction per attempt: a savepoint inside a caller transaction, so a unique
        // violation leaves the caller transaction usable for the next attempt.
        return await this.deps.db.transaction(async (tx) => {
          const [row] = await scopedQuery(tx, loras, tenantScope(tenantId)).insert({ ...values, version: version as number });
          if (!row) throw new LaunchwrightError('lora.register.failed', `The insert of LoRA "${input.name}" returned no row.`);
          return this.changed(tx, loraRegistered, toEntry(row));
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        if (attempt < attempts) continue;
        throw new LaunchwrightError('lora.version.exists', `LoRA "${input.name}" of this owner already has ${input.version === undefined ? 'the next version' : `version ${input.version}`}.`, {
          cause: error,
          context: { name: input.name, ownerKind: owner.kind, ownerId, version: input.version ?? null },
        });
      }
    }
  }

  async review(actor: Actor, id: string, decision: LoraDecision, reason?: string, opts: WriteOptions = {}): Promise<LoraEntry> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').review(actor, id, decision, reason);
    if (!DECISIONS.includes(decision)) {
      throw new LaunchwrightError('lora.review.decision', `A LoRA review decision is "approved" or "rejected", not "${String(decision)}".`, { context: { id, decision } });
    }
    const found = await this.find(actor, id);
    if (!found) throw new LaunchwrightError('lora.not-found', `LoRA ${id} does not exist in this tenant or in the system catalog.`, { context: { id, tenantId: actor.tenantId } });
    await this.authorize(actor, 'lora.review', found.tenantId);
    return this.deps.db.transaction(async (tx) => {
      const [row] = await scopedQuery(tx, loras, tenantScope(found.tenantId)).update(
        { reviewStatus: decision, reviewedBy: actor.userId, reviewReason: reason ?? null, reviewedAt: (this.deps.clock ?? systemClock).date() },
        eq(loras.id, id),
      );
      if (!row) throw new LaunchwrightError('lora.not-found', `LoRA ${id} was deleted during the review.`, { context: { id } });
      return this.changed(tx, loraReviewed, toEntry(row));
    });
  }

  /** Emits `event` in `tx`, the transaction of the change, and gives the entry back. */
  private async changed(tx: Db, event: EventDef<LoraChangedPayload>, e: LoraEntry): Promise<LoraEntry> {
    const payload = { loraId: e.id, tenantId: e.tenantId, ownerKind: e.ownerKind, ownerId: e.ownerId, name: e.name, version: e.version, reviewStatus: e.reviewStatus };
    await this.deps.events?.emit(event, payload, { tx });
    return e;
  }

  async list(actor: Actor, filter: LoraFilter = {}): Promise<LoraEntry[]> {
    const { limit } = pageWindow(filter.limit === undefined ? {} : { pageSize: filter.limit }, { max: this.cfg.maxLimit, size: this.cfg.defaultLimit ?? DEFAULT_LIMIT });
    const offset = filter.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0) {
      throw new LaunchwrightError('lora.list.offset', 'The LoRA page offset must be an integer of 0 or more.', { context: { offset } });
    }
    if (filter.reviewStatus !== undefined && !REVIEW_STATUSES.includes(filter.reviewStatus)) {
      throw new LaunchwrightError('lora.list.status', `A LoRA review status is one of ${REVIEW_STATUSES.join(', ')}.`, { context: { reviewStatus: filter.reviewStatus } });
    }
    if (filter.ownerKind !== undefined && !OWNER_KINDS.includes(filter.ownerKind)) {
      throw new LaunchwrightError('lora.list.owner', `A LoRA owner kind is one of ${OWNER_KINDS.join(', ')}.`, { context: { ownerKind: filter.ownerKind } });
    }
    await this.authorize(actor, 'lora.read', actor.tenantId);
    const conditions: SQL[] = [this.visible(actor, filter.includeSystem ?? true)];
    if (filter.baseModel !== undefined) conditions.push(eq(loras.baseModel, filter.baseModel));
    if (filter.reviewStatus !== undefined) conditions.push(eq(loras.reviewStatus, filter.reviewStatus));
    if (filter.ownerKind !== undefined) conditions.push(eq(loras.ownerKind, filter.ownerKind));
    if (filter.ownerId !== undefined) conditions.push(eq(loras.ownerId, filter.ownerId));
    if (filter.name !== undefined) conditions.push(eq(loras.name, filter.name));
    const rows = await this.deps.db
      .select()
      .from(loras)
      .where(and(...conditions))
      .orderBy(desc(loras.createdAt), desc(loras.id))
      .limit(limit)
      .offset(offset);
    return rows.map(toEntry);
  }

  async get(actor: Actor, id: string): Promise<LoraEntry | undefined> {
    await this.authorize(actor, 'lora.read', actor.tenantId);
    return this.find(actor, id);
  }

  /** `tenant_id IN (<actor tenant>, SYSTEM_TENANT_ID)`, or the actor tenant alone. */
  protected visible(actor: Actor, includeSystem: boolean): SQL {
    // tenantScope throws `db.tenant.invalid` for a tenant id that is not a UUID.
    tenantScope(actor.tenantId);
    return includeSystem ? inArray(loras.tenantId, [actor.tenantId, SYSTEM_TENANT_ID]) : eq(loras.tenantId, actor.tenantId);
  }

  protected async find(actor: Actor, id: string): Promise<LoraEntry | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await this.deps.db
      .select()
      .from(loras)
      .where(and(this.visible(actor, true), eq(loras.id, id)))
      .limit(1);
    return row ? toEntry(row) : undefined;
  }

  protected async authorize(actor: Actor, permission: string, tenantId: string): Promise<void> {
    if (await this.deps.rbac.can(actor, permission, tenantId)) return;
    const where = tenantId === SYSTEM_TENANT_ID ? 'the system catalog' : `tenant ${tenantId}`;
    throw new LaunchwrightError('lora.forbidden', `This action needs permission "${permission}" in ${where}.`, {
      context: { userId: actor.userId, permission, tenantId },
    });
  }
}

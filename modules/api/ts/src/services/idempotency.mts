// Idempotency keys: one stored response per caller and key, for 24 hours by default.
import { type Db, DEFAULT_TENANT_ID, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { requestTenant } from '@launchwrighthq/rbac';
import { eq, lte } from 'drizzle-orm';
import { apiIdempotency } from '../schema.mts';
import { IDEMPOTENCY } from '../tokens.mts';
import { callerKey } from './actor.mts';
import { errorFields } from './errors.mts';
import { sha256Hex, stableJson } from './secrets.mts';

/** 1 to 255 visible ASCII characters. */
const KEY = /^[\x21-\x7e]{1,255}$/;

export interface IdempotencyStart {
  tenantId: string;
  caller: string;
  key: string;
  requestHash: string;
}

export type IdempotencyBegin = { kind: 'new'; id: string } | { kind: 'replay'; status: number; value: unknown };

/** The `api_idempotency` rows. */
export class IdempotencyStore {
  constructor(
    protected readonly db: Db,
    protected readonly ttlHours = 24,
    protected readonly now: () => Date = () => systemClock.date(),
  ) {}

  /**
   * Claims the key, or gives the stored response. The same key with another request hash: 422
   * `api.idempotency.mismatch`. A first request that still runs: 409 `api.idempotency.running`.
   */
  async begin(s: IdempotencyStart, opts: WriteOptions = {}): Promise<IdempotencyBegin> {
    if (opts.tx) return withTx(this, opts.tx).begin(s);
    if (!KEY.test(s.key)) throw new HttpError(400, 'api.idempotency.key', 'Idempotency-Key must be 1 to 255 visible ASCII characters');
    const q = scopedQuery(this.db, apiIdempotency, tenantScope(s.tenantId));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = this.now();
      const row = await q.first(eq(apiIdempotency.caller, s.caller), eq(apiIdempotency.key, s.key));
      if (row !== undefined && row.expiresAt <= now) {
        await q.delete(eq(apiIdempotency.id, row.id));
        continue;
      }
      if (row !== undefined) {
        if (!safeEqual(row.requestHash, s.requestHash)) {
          throw new HttpError(422, 'api.idempotency.mismatch', 'This Idempotency-Key was used with another request. Use a new key.');
        }
        if (row.status === null) throw new HttpError(409, 'api.idempotency.running', 'The first request with this Idempotency-Key still runs. Retry later.');
        return { kind: 'replay', status: row.status, value: row.body?.value };
      }
      const inserted = await this.db
        .insert(apiIdempotency)
        .values({
          tenantId: s.tenantId,
          caller: s.caller,
          key: s.key,
          requestHash: s.requestHash,
          expiresAt: new Date(now.getTime() + this.ttlHours * 3_600_000),
        })
        .onConflictDoNothing()
        .returning({ id: apiIdempotency.id });
      if (inserted[0] !== undefined) return { kind: 'new', id: inserted[0].id };
    }
    throw new HttpError(409, 'api.idempotency.running', 'The first request with this Idempotency-Key still runs. Retry later.');
  }

  /** Stores the response of a claimed key. */
  async complete(tenantId: string, id: string, status: number, value: unknown, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).complete(tenantId, id, status, value);
    await scopedQuery(this.db, apiIdempotency, tenantScope(tenantId)).update({ status, body: { value: value ?? null } }, eq(apiIdempotency.id, id));
  }

  /** Frees a claimed key after a failure, so the client can retry with the same key. */
  async abandon(tenantId: string, id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).abandon(tenantId, id);
    await scopedQuery(this.db, apiIdempotency, tenantScope(tenantId)).delete(eq(apiIdempotency.id, id));
  }

  /** Deletes the expired rows of every tenant. Returns the count. */
  async prune(opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).prune();
    const rows = await this.db.delete(apiIdempotency).where(lte(apiIdempotency.expiresAt, this.now())).returning({ id: apiIdempotency.id });
    return rows.length;
  }
}

/** The result of `withIdempotency`. `replayed` is true for a stored response. */
export interface IdempotentResult {
  value: unknown;
  status: number;
  replayed: boolean;
}

/** The stored form of a kept refusal. The row holds its status. */
interface StoredRefusal {
  code: string;
  message: string;
  fields: Record<string, unknown>;
}

/** The refusal of a stored answer, marked as a replay. A stored success has a status under 400. */
function replayedRefusal(status: number, value: unknown): HttpError {
  const { code, message, fields } = value as StoredRefusal;
  return new HttpError(status, code, message, { fields, headers: { 'idempotent-replayed': 'true' } });
}

/**
 * Runs `run` once per caller and key. `scope` names the operation (method and path, or the MCP
 * tool), and goes into the request hash with the input. A result that is a `Response` is not
 * stored. A failure frees the key. `length` narrows the key length of the store: a key outside it
 * gives 400 `api.idempotency.key`. When `keep` is true for an `HttpError` of `run`, its status,
 * code, message and fields are the stored answer, and a repeat throws the same refusal.
 */
export async function withIdempotency(
  ctx: RequestContext,
  key: string,
  scope: string,
  input: unknown,
  run: () => Promise<unknown>,
  length?: { minLength: number; maxLength: number },
  keep?: (err: HttpError) => boolean,
): Promise<IdempotentResult> {
  if (length !== undefined && (key.length < length.minLength || key.length > length.maxLength)) {
    throw new HttpError(400, 'api.idempotency.key', `Idempotency-Key must be ${length.minLength} to ${length.maxLength} visible ASCII characters`);
  }
  if (!ctx.container.has(IDEMPOTENCY)) {
    throw new LaunchwrightError('api.idempotency.unbound', 'An Idempotency-Key needs the IDEMPOTENCY store. Add apiProvider to the app.');
  }
  const store = ctx.get(IDEMPOTENCY);
  const tenantId = (ctx.actor as { tenantId?: unknown } | undefined)?.tenantId;
  // An anonymous caller has only an address, which two tenant hosts can share.
  const tenant = typeof tenantId === 'string' ? tenantId : (requestTenant(ctx) ?? DEFAULT_TENANT_ID);
  const begun = await store.begin({ tenantId: tenant, caller: callerKey(ctx), key, requestHash: sha256Hex(stableJson({ scope, input })) });
  if (begun.kind === 'replay' && begun.status >= 400) throw replayedRefusal(begun.status, begun.value);
  if (begun.kind === 'replay') return { value: begun.value, status: begun.status, replayed: true };
  let value: unknown;
  try {
    value = await run();
  } catch (err) {
    if (err instanceof HttpError && keep?.(err) === true) {
      const refusal: StoredRefusal = { code: err.code, message: err.message, fields: errorFields(err) };
      await store.complete(tenant, begun.id, err.status, refusal);
    } else {
      await store.abandon(tenant, begun.id);
    }
    throw err;
  }
  if (value instanceof Response) {
    await store.abandon(tenant, begun.id);
    return { value, status: value.status, replayed: false };
  }
  const status = value === undefined || value === null ? 204 : 200;
  await store.complete(tenant, begun.id, status, value);
  return { value, status, replayed: false };
}

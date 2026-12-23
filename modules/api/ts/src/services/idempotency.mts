// Idempotency keys: one stored response per caller and key, for 24 hours by default. The table holds
// a hash of the key, and the key itself seals the stored response. So a person who reads the table
// reads no response, unless the key is a word that can be guessed. A random key is the safe choice.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { type Db, DEFAULT_TENANT_ID, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { requestTenant } from '@launchwrighthq/rbac';
import { eq, inArray, lte } from 'drizzle-orm';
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

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** What the `key` column holds. */
const lookupOf = (s: IdempotencyStart): string => sha256Hex(stableJson(['api.idempotency', s.tenantId, s.caller, s.key]));

/** The AES-256 key of one row, from the idempotency key that only the caller holds. */
const sealingKey = (s: IdempotencyStart, id: string): Buffer => Buffer.from(hkdfSync('sha256', s.key, id, `api.idempotency:${s.tenantId}`, 32));

/** AES-256-GCM as base64url of nonce, ciphertext and tag. */
function sealed(s: IdempotencyStart, id: string, value: unknown): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', sealingKey(s, id), nonce, { authTagLength: TAG_BYTES });
  const body = Buffer.concat([cipher.update(JSON.stringify(value ?? null), 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
}

function opened(s: IdempotencyStart, id: string, text: unknown): unknown {
  try {
    const raw = Buffer.from(String(text), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', sealingKey(s, id), raw.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES)), decipher.final()]).toString('utf8'));
  } catch (cause) {
    throw new LaunchwrightError('api.idempotency.open', `The stored response of the idempotency row ${id} does not open.`, { cause, context: { id } });
  }
}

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
    const lookup = lookupOf(s);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = this.now();
      // A replica of an older release stores the key and the response as they are.
      const row = await q.first(eq(apiIdempotency.caller, s.caller), inArray(apiIdempotency.key, [lookup, s.key]));
      if (row !== undefined && row.expiresAt <= now) {
        await q.delete(eq(apiIdempotency.id, row.id));
        continue;
      }
      if (row !== undefined) {
        if (!safeEqual(row.requestHash, s.requestHash)) {
          throw new HttpError(422, 'api.idempotency.mismatch', 'This Idempotency-Key was used with another request. Use a new key.');
        }
        if (row.status === null) throw new HttpError(409, 'api.idempotency.running', 'The first request with this Idempotency-Key still runs. Retry later.');
        return { kind: 'replay', status: row.status, value: row.key === lookup ? opened(s, row.id, row.body?.value) : row.body?.value };
      }
      const inserted = await this.db
        .insert(apiIdempotency)
        .values({
          tenantId: s.tenantId,
          caller: s.caller,
          key: lookup,
          requestHash: s.requestHash,
          expiresAt: new Date(now.getTime() + this.ttlHours * 3_600_000),
        })
        .onConflictDoNothing()
        .returning({ id: apiIdempotency.id });
      if (inserted[0] !== undefined) return { kind: 'new', id: inserted[0].id };
    }
    throw new HttpError(409, 'api.idempotency.running', 'The first request with this Idempotency-Key still runs. Retry later.');
  }

  /** Seals and stores the response of the claimed row `id`. */
  async complete(s: IdempotencyStart, id: string, status: number, value: unknown, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).complete(s, id, status, value);
    await scopedQuery(this.db, apiIdempotency, tenantScope(s.tenantId)).update({ status, body: { value: sealed(s, id, value) } }, eq(apiIdempotency.id, id));
  }

  /** Frees a claimed key after a refusal, so the client can retry with the same key. */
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

/** The stored form of a failure: what a repeat of the request throws. The row holds its status. */
interface StoredFailure {
  code: string;
  message: string;
  /** The extra fields of a kept refusal. */
  fields?: Record<string, unknown>;
}

/** The failure of a stored answer, marked as a replay. A stored success has a status under 400. */
function replayedFailure(status: number, value: unknown): HttpError {
  const { code, message, fields } = value as StoredFailure;
  return new HttpError(status, code, message, { ...(fields === undefined ? {} : { fields }), headers: { 'idempotent-replayed': 'true' } });
}

/** True for a refusal: the request was judged and changed nothing. */
const refused = (err: unknown): err is HttpError => err instanceof HttpError && err.status < 500;

/** The status and the stored form of a failure that is no refusal. The text of a server fault stays out. */
function failureOf(err: unknown): { status: number; failure: StoredFailure } {
  if (err instanceof HttpError) return { status: err.status, failure: { code: err.code, message: err.message } };
  return { status: 500, failure: { code: 'api.idempotency.failed', message: 'The first request with this Idempotency-Key failed and may have changed data. Read the state, then use a new key.' } };
}

/**
 * Runs `run` once per caller and key. `scope` names the operation (method and path, or the MCP
 * tool), and goes into the request hash with the input. A result that is a `Response` is not
 * stored. A refusal (4xx) frees the key, unless `keep` is true for it: then its status, code,
 * message and fields are the stored answer. Any other failure can come after a write, so the key
 * stays taken. A repeat gets a stored failure again. `length` narrows the key length of the store:
 * a key outside it gives 400 `api.idempotency.key`.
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
  const start: IdempotencyStart = { tenantId: tenant, caller: callerKey(ctx), key, requestHash: sha256Hex(stableJson({ scope, input })) };
  const begun = await store.begin(start);
  if (begun.kind === 'replay' && begun.status >= 400) throw replayedFailure(begun.status, begun.value);
  if (begun.kind === 'replay') return { value: begun.value, status: begun.status, replayed: true };
  let value: unknown;
  try {
    value = await run();
  } catch (err) {
    if (!refused(err)) {
      const { status, failure } = failureOf(err);
      await store.complete(start, begun.id, status, failure);
    } else if (keep?.(err) === true) {
      const refusal: StoredFailure = { code: err.code, message: err.message, fields: errorFields(err) };
      await store.complete(start, begun.id, err.status, refusal);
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
  await store.complete(start, begun.id, status, value);
  return { value, status, replayed: false };
}

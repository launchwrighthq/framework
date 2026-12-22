// The ambient tenant: one frame per request, job or command, which every query on a tenant table reads.
import { AsyncLocalStorage } from 'node:async_hooks';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { markAcrossTenants, type UniqueKey } from './tenant-schema.mts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `one`: a frame of one tenant, empty until `bindTenant`. `many`: `inTenants`. `across`: `acrossTenants`. */
type TenantFrame = { readonly fallback: DefaultTenant } & (
  | { readonly kind: 'one'; tenant: string | undefined; readonly raw: boolean }
  | { readonly kind: 'many'; readonly tenants: readonly string[] }
  | { readonly kind: 'across' }
);

/** The tenant of an app outside a bound tenant. Null: the app has none. Undefined: the frame names no app. */
type DefaultTenant = string | null | undefined;

/** What a query sees: no tenant, one tenant, several tenants for reads, or every tenant. */
export type Ambient =
  | { readonly kind: 'none' }
  | { readonly kind: 'one'; readonly tenant: string; readonly raw: boolean }
  | { readonly kind: 'many'; readonly tenants: readonly string[] }
  | { readonly kind: 'across' };

interface Slot {
  readonly frames: AsyncLocalStorage<TenantFrame | undefined>;
  /** The default tenant of each booted app, null for an app without one. */
  readonly apps: Map<object, string | null>;
}

// On globalThis under `Symbol.for`, so two copies of this package see one ambient tenant.
const SLOT = Symbol.for('launchwright.db.tenantContext');
const holder = globalThis as { [SLOT]?: Slot };
const slot: Slot = (holder[SLOT] ??= { frames: new AsyncLocalStorage(), apps: new Map() });

/** Gives `id` in lower case. Throws `db.tenant.invalid` when it is not a UUID. */
export function checkTenantId(id: string): string {
  if (!UUID.test(id)) throw new LaunchwrightError('db.tenant.invalid', `Tenant id "${id}" is not a UUID.`, { context: { tenantId: id } });
  return id.toLowerCase();
}

/** The error for a query on `table`, or for a call that needs a tenant, when no tenant is bound. */
export function missingTenant(table?: string): LaunchwrightError {
  const what = table === undefined ? 'No tenant is bound here' : `The query on tenant table ${table} has no tenant`;
  return new LaunchwrightError('db.tenant.missing', `${what}. Run it in a request or a job of a tenant, or in asTenant(id, fn). For work over several tenants, use inTenants or acrossTenants.`, {
    context: table === undefined ? {} : { table },
  });
}

/** The error for a write to `table` in a frame of several tenants. */
export function manyTenants(table: string): LaunchwrightError {
  return new LaunchwrightError('db.tenant.many', `inTenants() only reads, so it refuses the write to tenant table ${table}. Write in asTenant(id, fn).`, { context: { table } });
}

/** The default tenant that every booted app of the process has. Apps that differ have none in common. */
function commonDefault(): string | null {
  const [first = null, ...others] = new Set(slot.apps.values());
  return others.length === 0 ? first : null;
}

/**
 * The ambient tenant for a query. `fallback` is the tenant outside a bound frame, null for none.
 * Undefined takes the one of the app that opened the frame, else the one that all booted apps share.
 */
export function ambientTenant(fallback?: string | null): Ambient {
  const frame = slot.frames.getStore();
  if (frame !== undefined && frame.kind !== 'one') return frame;
  const own = fallback === undefined ? frame?.fallback : fallback;
  const tenant = frame?.tenant ?? (own === undefined ? commonDefault() : own);
  return tenant === null ? { kind: 'none' } : { kind: 'one', tenant, raw: frame?.raw ?? false };
}

/** The one ambient tenant. Undefined without a tenant, in `inTenants` and in `acrossTenants`. */
export function currentTenant(): string | undefined {
  const ambient = ambientTenant();
  return ambient.kind === 'one' ? ambient.tenant : undefined;
}

/** The one ambient tenant. Throws `db.tenant.missing` where `currentTenant()` gives undefined. */
export function requireTenant(): string {
  const tenant = currentTenant();
  if (tenant === undefined) throw missingTenant();
  return tenant;
}

/** Records the default tenant of `app`, null for none. The `db` provider calls it at boot. */
export function bindAppTenant(app: object, id: string | null): void {
  slot.apps.set(app, id === null ? null : checkTenantId(id));
}

/** Forgets the default tenant of `app`. The `db` provider calls it at shutdown. */
export function releaseAppTenant(app: object): void {
  slot.apps.delete(app);
}

/** The default tenant of the frame around this call. */
function inherited(): DefaultTenant {
  return slot.frames.getStore()?.fallback;
}

/** Awaits `fn` inside the frame, so a query that `fn` returns without `await` also runs in it. */
function within<T>(frame: TenantFrame, fn: () => PromiseLike<T> | T): Promise<T> {
  return slot.frames.run(frame, async () => await fn());
}

/**
 * Runs `fn` in a new frame with no tenant, and gives its result. `bindTenant` then sets the tenant
 * once. Until then, `defaultTenant` is the tenant, and null means none. Absent: the default of the
 * frame around it, else the one that all booted apps share. `runInAppFrame` takes it from an app.
 */
export function runInTenantFrame<T>(fn: () => T, defaultTenant?: string | null): T {
  const fallback = defaultTenant === undefined ? inherited() : defaultTenant === null ? null : checkTenantId(defaultTenant);
  return slot.frames.run({ kind: 'one', tenant: undefined, raw: false, fallback }, fn);
}

/**
 * Sets the tenant of the open frame. The same tenant again does nothing. Another tenant, also in
 * `inTenants` and `acrossTenants`, throws `db.tenant.rebound`. Without a frame, throws `db.tenant.missing`.
 */
export function bindTenant(id: string): void {
  const tenant = checkTenantId(id);
  const frame = slot.frames.getStore();
  if (frame === undefined) {
    throw new LaunchwrightError('db.tenant.missing', 'bindTenant() has no open frame. Call it inside runInTenantFrame(fn).', { context: { tenantId: tenant } });
  }
  if (frame.kind === 'one' && (frame.tenant ?? tenant) === tenant) {
    frame.tenant = tenant;
    return;
  }
  const bound = frame.kind === 'one' ? `tenant ${frame.tenant}` : 'several tenants';
  throw new LaunchwrightError('db.tenant.rebound', `The frame already holds ${bound}, so it cannot take tenant ${tenant}. Use asTenant(id, fn) for a part of the work.`, {
    context: { tenantId: tenant },
  });
}

/** Runs `fn` as the tenant `id`, also inside the frame of another tenant. */
export async function asTenant<T>(id: string, fn: () => PromiseLike<T> | T): Promise<T> {
  return within({ kind: 'one', tenant: checkTenantId(id), raw: false, fallback: inherited() }, fn);
}

/** Runs `fn` with reads over the rows of `ids`. A write to a tenant table throws `db.tenant.many`. */
export async function inTenants<T>(ids: readonly string[], fn: () => PromiseLike<T> | T): Promise<T> {
  return within({ kind: 'many', tenants: [...new Set(ids.map(checkTenantId))], fallback: inherited() }, fn);
}

function checkReason(helper: string, reason: string): void {
  if (reason.trim() === '') throw new LaunchwrightError('db.tenant.reason', `${helper}(reason, fn) needs a reason, a short text for the reader.`);
}

async function runAcross<T>(reason: string, fn: () => PromiseLike<T> | T): Promise<T> {
  checkReason('acrossTenants', reason);
  return within({ kind: 'across', fallback: inherited() }, fn);
}

/** Marks a unique key of a tenant table that stays unique over all tenants. */
export function acrossTenants<K extends UniqueKey>(key: K): K;
/**
 * Runs `fn` with no tenant filter: it reads and writes the rows of every tenant, raw SQL included.
 * An insert must name its tenant. `reason` says in the code why the work crosses tenants.
 */
export function acrossTenants<T>(reason: string, fn: () => PromiseLike<T> | T): Promise<T>;
export function acrossTenants(first: UniqueKey | string, fn?: () => unknown): unknown {
  if (typeof first !== 'string') return markAcrossTenants(first);
  return runAcross(first, fn as () => unknown);
}

/**
 * Runs `fn`, which gets the ambient tenant, with raw SQL on tenant tables allowed. The SQL must hold
 * its own tenant condition. A query that the client builds keeps its filter.
 */
export async function rawInTenant<T>(reason: string, fn: (tenant: string) => PromiseLike<T> | T): Promise<T> {
  checkReason('rawInTenant', reason);
  const tenant = requireTenant();
  return within({ kind: 'one', tenant, raw: true, fallback: inherited() }, () => fn(tenant));
}

/** `fn` bound to the frame of this moment, for a callback that runs later. */
export function keepTenant<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const frame = slot.frames.getStore();
  return (...args) => slot.frames.run(frame, () => fn(...args));
}

/**
 * `fn` outside the tenant of this moment, for an event of a connection that a request happened to
 * open. It keeps the default tenant of the app.
 */
export function withoutTenant<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const fallback = inherited();
  if (fallback === undefined) return (...args) => slot.frames.run(undefined, () => fn(...args));
  return (...args) => runInTenantFrame(() => fn(...args), fallback);
}

// The view of the storage manager that keeps the objects of each tenant under `<tenant>/`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ObjectInfo, StorageDriver } from '../drivers/storage/contract.mts';
import { assertKey, assertPrefix, type KeyVars, type PresignRequest, storageKey } from './keys.mts';
import type { PresignedRequest, StorageManager } from './manager.mts';

/** The variables of a template. The view gives `tenant` itself. */
export type TenantKeyVars = KeyVars & { readonly tenant?: never };

/** The storage of the current tenant. The keys it takes and gives have no tenant part, except `fullKey`. */
export interface TenantStorage {
  /** The driver `name`, or the default one, on the objects of the current tenant. */
  driver(name?: string): StorageDriver;
  /** The key of a named template that starts with `{tenant}/`, without that part. */
  key(name: string, vars: TenantKeyVars, opts?: { generation?: number }): string;
  /** `StorageManager.presign` for an object of the current tenant. */
  presign(name: string, vars: TenantKeyVars, req: PresignRequest & { generation?: number; driver?: string }): Promise<PresignedRequest>;
  /** The key of the object in the plain store, for example for a public URL. */
  fullKey(key: string): string;
}

/** `prefix` gives `<tenant>/` at each call. */
function tenantDriver(inner: StorageDriver, prefix: () => string): StorageDriver {
  const own = (key: string): string => `${prefix()}${assertKey(key)}`;
  const strip = (info: ObjectInfo, start: string): ObjectInfo => ({ ...info, key: info.key.slice(start.length) });
  async function* listed(start: string, rest: string): AsyncGenerator<ObjectInfo> {
    for await (const info of inner.list(`${start}${rest}`)) yield strip(info, start);
  }
  const getStream = inner.getStream?.bind(inner);
  return {
    name: inner.name,
    specVersion: inner.specVersion,
    capabilities: inner.capabilities,
    ...(inner.allowsReplicaLocal === undefined ? {} : { allowsReplicaLocal: inner.allowsReplicaLocal }),
    supports: (cap) => inner.supports(cap),
    put: async (key, body, opts) => inner.put(own(key), body, opts),
    get: async (key) => inner.get(own(key)),
    ...(getStream === undefined ? {} : { getStream: async (key: string) => getStream(own(key)) }),
    head: async (key) => {
      const start = prefix();
      const info = await inner.head(own(key));
      return info === null ? null : strip(info, start);
    },
    delete: async (key) => inner.delete(own(key)),
    deletePrefix: async (rest) => inner.deletePrefix(`${prefix()}${assertPrefix(rest, true)}`),
    copy: async (from, to, opts) => inner.copy(own(from), own(to), opts),
    // Reads the tenant now, not at the first step of the loop, which can run in another frame.
    list: (rest) => listed(prefix(), assertPrefix(rest)),
    presign: async (key, opts) => inner.presign(own(key), opts),
  };
}

/**
 * A view of `storage` with the tenant in each key: key `k` is the object `<tenant>/k`. `tenant`
 * gives the current tenant at each call and throws without one: pass `requireTenant` of the `db`
 * module, which this module does not depend on. A template that does not start with `{tenant}/`
 * throws `storage.tenant.template`, because its objects belong to no tenant.
 */
export function tenantStorage(storage: StorageManager, tenant: () => string): TenantStorage {
  // storageKey refuses a tenant that is empty or holds a slash.
  const prefix = (): string => `${storageKey('{tenant}', { tenant: tenant() })}/`;
  const varsOf = (name: string, vars: TenantKeyVars): KeyVars => {
    if (!storage.template(name).template.startsWith('{tenant}/')) {
      throw new LaunchwrightError('storage.tenant.template', `Storage template "${name}" does not start with {tenant}/, so its keys belong to no tenant. Use the plain storage manager.`, {
        context: { template: name },
      });
    }
    return { ...vars, tenant: tenant() };
  };
  return {
    driver: (name) => tenantDriver(storage.driver(name), prefix),
    key: (name, vars, opts) => storage.key(name, varsOf(name, vars), opts).slice(prefix().length),
    presign: async (name, vars, req) => {
      const start = prefix();
      const signed = await storage.presign(name, varsOf(name, vars), req);
      return { ...signed, key: signed.key.slice(start.length) };
    },
    fullKey: (key) => `${prefix()}${assertKey(key)}`,
  };
}

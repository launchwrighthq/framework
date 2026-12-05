// The executor of a service method that writes: the caller's transaction, or the service's own Db.
import type { Db } from './client.mts';

/** `tx` in the form of `current`: a function that gives it when the service reads its Db lazily. */
function like(current: unknown, tx: Db): unknown {
  return typeof current === 'function' ? () => tx : tx;
}

/**
 * A view of `service` whose Db field is `tx`. `field` names the field: `db` by default, or
 * `<object>.<field>`, such as `deps.db`, for a Db inside an object field. A field that holds a
 * function, such as `db: () => Db`, gives `() => tx`. Every query of a method called on the view,
 * its reads included, runs in that transaction. Every other field reads and writes through to
 * `service`, so a cache that the method clears is the cache of `service`. Without `tx`, gives
 * `service` itself. `#private` fields do not work on the view.
 */
export function withTx<T extends object>(service: T, tx: Db | undefined, field = 'db'): T {
  if (tx === undefined) return service;
  const [name, inner] = field.split('.', 2) as [string, string | undefined];
  const current = Reflect.get(service, name) as Record<string, unknown>;
  const value = inner === undefined ? like(current, tx) : { ...current, [inner]: like(current[inner], tx) };
  return new Proxy(service, { get: (target, key, receiver) => (key === name ? value : Reflect.get(target, key, receiver)) });
}

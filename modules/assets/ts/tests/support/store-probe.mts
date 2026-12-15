// A probe around a storage driver: it counts the calls of each method, records the body kind of
// each put, and can break the body of a get after its first chunk.
import { Readable } from 'node:stream';
import type { StorageDriver } from '@launchwrighthq/storage';

export interface StoreProbe {
  driver: StorageDriver;
  calls: Record<string, number>;
  /** `stream` or `bytes`, one per put, in order. */
  putBodies: string[];
}

/** A body that gives its first chunk, then fails as a dropped connection does. */
function broken(body: Readable): Readable {
  return Readable.from(
    (async function* cut() {
      for await (const chunk of body) {
        yield chunk;
        throw new Error('connection reset by the store');
      }
    })(),
  );
}

/** Wraps `driver`. A get of a key that `breakGet` accepts gives a body that fails midway. */
export function probeStore(driver: StorageDriver, opts: { breakGet?: (key: string) => boolean } = {}): StoreProbe {
  const calls: Record<string, number> = {};
  const putBodies: string[] = [];
  const wrapped = new Proxy(driver, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== 'function') return value;
      const name = String(prop);
      return (...args: unknown[]) => {
        calls[name] = (calls[name] ?? 0) + 1;
        if (name === 'put') putBodies.push(args[1] instanceof Readable ? 'stream' : 'bytes');
        const result = (value as (...a: unknown[]) => unknown).apply(target, args);
        if (name !== 'get' || opts.breakGet?.(String(args[0])) !== true) return result;
        return (result as Promise<Readable | null>).then((body) => (body === null ? null : broken(body)));
      };
    },
  });
  return { driver: wrapped, calls, putBodies };
}

/** The count of store reads: list, head and get. */
export function reads(probe: StoreProbe): number {
  return (probe.calls.list ?? 0) + (probe.calls.head ?? 0) + (probe.calls.get ?? 0) + (probe.calls.getStream ?? 0);
}

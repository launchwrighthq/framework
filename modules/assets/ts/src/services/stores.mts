// The storage driver of a store. The deferred `s3` driver loads the AWS SDK on its first call, so a
// project without S3 never loads it.
import { resolve } from 'node:path';
import { BunnyStorageDriver, DeferredS3StorageDriver, FakeStorageDriver, LocalStorageDriver, type StorageDriver } from '@launchwrighthq/storage';
import type { AssetStore } from '../config.mts';

/** Builds the driver of a store. A test passes its own to share one fake store between checkouts. */
export type OpenStore = (name: string, store: AssetStore, credentials: Readonly<Record<string, string>>) => StorageDriver | Promise<StorageDriver>;

/** One store as a command uses it: the driver and the key prefix. */
export interface StoreHandle {
  name: string;
  driver: StorageDriver;
  prefix: string;
  /** True for a store that keeps no user metadata and lists the SHA-256 of each object as its etag (`bunny`). */
  listsSha256: boolean;
}

/** True when the store keeps no user metadata and lists the SHA-256 of each object as its etag. */
export function storeListsSha256(store: AssetStore): boolean {
  return store.driver === 'bunny';
}

/** The options of the storage driver of a store: the store without `driver` and `prefix`. */
function driverOptions(store: AssetStore): Record<string, unknown> {
  const options: Record<string, unknown> = { ...store };
  delete options.driver;
  delete options.prefix;
  return options;
}

/** The default `OpenStore`. A `local` root is relative to the checkout at `root`. */
export function storeOpener(root: string): OpenStore {
  return (_name, store, credentials) => {
    switch (store.driver) {
      case 's3':
        return new DeferredS3StorageDriver({ ...driverOptions(store), credentials: 'static', ...credentials });
      case 'local':
        return new LocalStorageDriver({ root: resolve(root, store.root) });
      case 'bunny':
        return new BunnyStorageDriver({ ...driverOptions(store), accessKey: credentials.secretAccessKey });
      case 'fake':
        return new FakeStorageDriver();
    }
  };
}

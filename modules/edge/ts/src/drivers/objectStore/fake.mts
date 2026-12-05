import { FakeStateDriver } from '../../services/fake.mts';
import type { ObjectStoreDriver, ObjectStoreSettings, StorageDriverConfig } from './contract.mts';

/** The `objectStore` fake: buckets in memory. The storage config points at an address that does not resolve. */
export class FakeObjectStoreDriver extends FakeStateDriver<ObjectStoreSettings> implements ObjectStoreDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('objectStore');
  }

  storageConfig(bucket: string): StorageDriverConfig {
    return { driver: 's3', config: { bucket, endpoint: 'https://fake.invalid', region: 'auto', forcePathStyle: true } };
  }
}

import { z } from '@launchwrighthq/kernel';
import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { OBJECT_STORE_SPEC_VERSION, type ObjectStoreDriver, type ObjectStoreSettings, type StorageDriverConfig } from './contract.mts';

export const config = z.looseObject({
  /** The main region of a new storage zone: `DE`, `NY`, `LA`, `SG` (Bunny API). Default `DE`. */
  storageRegion: z.enum(['DE', 'NY', 'LA', 'SG']).default('DE'),
});

interface StorageZone {
  Id: number;
  Name: string;
  Deleted?: boolean;
  Region?: string;
}

/**
 * Bunny Storage zones. A bucket is a storage zone of the same name. Objects go through the `bunny`
 * driver of the `storage` module; the zone password stays out of this driver's output.
 */
export class BunnyObjectStoreDriver extends EdgeBaseDriver<ObjectStoreSettings> implements ObjectStoreDriver {
  private readonly api: BunnyApi;
  private readonly region: string;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'objectStore', OBJECT_STORE_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'objectStore');
    this.api.apiKey();
    this.region = config.parse(cfg).storageRegion;
  }

  async read(s: ObjectStoreSettings): Promise<EdgeState> {
    const zones = await this.api.call<StorageZone[]>('GET', '/storagezone');
    const live = new Set(zones.filter((z) => z.Deleted !== true).map((z) => z.Name));
    return Object.fromEntries(s.buckets.filter((b) => live.has(b)).map((b) => [`bucket ${b}`, 'present']));
  }

  async apply(_s: ObjectStoreSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      await this.api.call('POST', '/storagezone', { Name: keyName(c.key, 'bucket'), Region: this.region });
    }
  }

  storageConfig(bucket: string): StorageDriverConfig {
    return { driver: 'bunny', config: { zone: bucket, region: this.region.toLowerCase() } };
  }
}

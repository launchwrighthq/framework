import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { OBJECT_STORE_SPEC_VERSION, type ObjectStoreDriver, type ObjectStoreSettings, type StorageDriverConfig } from './contract.mts';

/** R2 buckets of the account. Objects go through the `storage` module `s3` driver at the R2 endpoint. */
export class CloudflareObjectStoreDriver extends EdgeBaseDriver<ObjectStoreSettings> implements ObjectStoreDriver {
  private readonly api: CloudflareApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'objectStore', OBJECT_STORE_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'objectStore');
    this.api.account();
  }

  async read(s: ObjectStoreSettings): Promise<EdgeState> {
    const out = await this.api.call<{ buckets: Array<{ name: string }> }>('GET', `/accounts/${this.api.account()}/r2/buckets`);
    const names = new Set(out.buckets.map((b) => b.name));
    return Object.fromEntries(s.buckets.filter((b) => names.has(b)).map((b) => [`bucket ${b}`, 'present']));
  }

  async apply(_s: ObjectStoreSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) await this.api.call('POST', `/accounts/${this.api.account()}/r2/buckets`, { name: keyName(c.key, 'bucket') });
  }

  storageConfig(bucket: string): StorageDriverConfig {
    return {
      driver: 's3',
      config: { bucket, region: 'auto', endpoint: `https://${this.api.config.accountId ?? ''}.r2.cloudflarestorage.com`, forcePathStyle: true },
    };
  }
}

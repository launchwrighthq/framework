import { LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import { amzDate, EMPTY_SHA256, sigV4Authorization } from '../../services/fastly-api.mts';
import { edgeRequest } from '../../services/provider-fetch.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { OBJECT_STORE_SPEC_VERSION, type ObjectStoreDriver, type ObjectStoreSettings, type StorageDriverConfig } from './contract.mts';

const config = z.looseObject({
  /** An Object Storage access key with full access and read-write scope: only that key can create buckets. */
  objectStorageAccessKeyId: z.string().min(1),
  objectStorageSecretAccessKey: z.string().min(1),
  /** The Object Storage region, for example `us-east-1` or `eu-central-1`. These are not AWS regions. */
  objectStorageRegion: z.string().regex(/^[a-z]{2}-[a-z]+-\d$/, 'must be a Fastly Object Storage region such as us-east-1'),
});

/**
 * Fastly Object Storage buckets through its S3 API (`https://<region>.object.fastlystorage.app`),
 * signed with SigV4: `HeadBucket` to read, `CreateBucket` to apply.
 */
export class FastlyObjectStoreDriver extends EdgeBaseDriver<ObjectStoreSettings> implements ObjectStoreDriver {
  private readonly cfg: z.infer<typeof config>;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps, opts: { now?: () => Date } = {}) {
    super('fastly', 'objectStore', OBJECT_STORE_SPEC_VERSION);
    this.cfg = config.parse(cfg);
    this.fetchFn = deps.fetch;
    this.now = opts.now ?? systemClock.date;
  }

  private get host(): string {
    return `${this.cfg.objectStorageRegion}.object.fastlystorage.app`;
  }

  private async s3(method: 'HEAD' | 'PUT', bucket: string): Promise<Response> {
    const path = `/${encodeURIComponent(bucket)}`;
    const headers: Record<string, string> = { host: this.host, 'x-amz-content-sha256': EMPTY_SHA256, 'x-amz-date': amzDate(this.now()) };
    const authorization = sigV4Authorization(
      {
        accessKeyId: this.cfg.objectStorageAccessKeyId,
        secretAccessKey: this.cfg.objectStorageSecretAccessKey,
        region: this.cfg.objectStorageRegion,
        service: 's3',
      },
      { method, path, headers, payloadHash: EMPTY_SHA256 },
    );
    // The runtime sets the host header from the URL; it is signed, not sent.
    const sent = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== 'host'));
    return edgeRequest(this.fetchFn, { supplier: 'fastly', label: 'Fastly Object Storage', method, url: `https://${this.host}${path}`, path, headers: { ...sent, authorization } });
  }

  private static fail(res: Response, method: string, bucket: string): LaunchwrightError {
    return new LaunchwrightError('edge.fastly.request', `Fastly Object Storage ${method} /${bucket} returned ${res.status}`, {
      context: { method, path: `/${bucket}`, status: res.status },
    });
  }

  async read(s: ObjectStoreSettings): Promise<EdgeState> {
    const out: EdgeState = {};
    for (const bucket of s.buckets) {
      const res = await this.s3('HEAD', bucket);
      if (res.status === 200) out[`bucket ${bucket}`] = 'present';
      else if (res.status !== 404) throw FastlyObjectStoreDriver.fail(res, 'HEAD', bucket);
    }
    return out;
  }

  async apply(_s: ObjectStoreSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const bucket = keyName(c.key, 'bucket');
      const res = await this.s3('PUT', bucket);
      await res.text();
      if (!res.ok) throw FastlyObjectStoreDriver.fail(res, 'PUT', bucket);
    }
  }

  storageConfig(bucket: string): StorageDriverConfig {
    return { driver: 's3', config: { bucket, endpoint: `https://${this.host}`, region: this.cfg.objectStorageRegion, forcePathStyle: true } };
  }
}

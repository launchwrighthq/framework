import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, requestText } from '../../services/http.mts';
import { signGet } from '../../services/sigv4.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const hetznerS3StatusConfig = z.strictObject({
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  /** The location endpoint, for example `https://fsn1.your-objectstorage.com`. */
  endpoint: z.url(),
  /** The S3 region. Default: the first label of the endpoint host (`fsn1`). */
  region: z.string().min(1).optional(),
});

/**
 * Hetzner Object Storage: a SigV4-signed `ListBuckets` (`GET /`). Hetzner bills object storage on
 * the Cloud account and gives no balance over S3, so the probe proves the key pair only.
 */
export class HetznerS3StatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof hetznerS3StatusConfig>;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('hetzner-s3', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = hetznerS3StatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.now = opts.now ?? (() => systemClock.date());
  }

  async probe(): Promise<StatusReading> {
    const host = new URL(this.cfg.endpoint).host;
    const region = this.cfg.region ?? host.split('.')[0] ?? 'us-east-1';
    const signed = signGet({ endpoint: this.cfg.endpoint, path: '/', region, accessKeyId: this.cfg.accessKeyId, secretAccessKey: this.cfg.secretAccessKey, at: this.now() });
    const { text } = await requestText(this.fetchFn, 'status', 'hetzner-s3', { url: signed.url, headers: signed.headers }, { accept: 'application/xml' });
    if (!text.includes('ListAllMyBucketsResult')) {
      throw new LaunchwrightError('ops.status.read', `hetzner-s3: ${host} answered ListBuckets with a body that is not a bucket list`, {
        context: { supplier: 'hetzner-s3', host, field: 'ListAllMyBucketsResult' },
      });
    }
    const buckets = (text.match(/<Bucket>/g) ?? []).length;
    return { ok: true, detail: `signed request accepted on ${region}, ${buckets} buckets; no balance over S3` };
  }
}

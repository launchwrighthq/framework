// The config of the `s3` driver, apart from the driver, so a boot checks it without the AWS SDK.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { MIN_PART_SIZE } from '../drivers/storage/contract.mts';

/** An optional key. An empty value, as an empty env key gives, means not set. */
const optionalKey = z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional());

/** The default of `storage.drivers.<name>.timeoutMs` of the network drivers, in milliseconds. */
export const DEFAULT_STORAGE_TIMEOUT_MS = 30_000;

/** Config of the `s3` driver. One driver serves AWS S3, Cloudflare, Garage, Hetzner and Contabo by `endpoint`. */
export const s3Config = z
  .strictObject({
    bucket: z.string().min(1),
    /** `auto` for Cloudflare. */
    region: z.string().min(1).default('us-east-1'),
    /** Omit for AWS S3. For example `https://<account>.r2.cloudflarestorage.com`. */
    endpoint: z.url().optional(),
    /** True gives `<endpoint>/<bucket>/<key>`. False gives `<bucket>.<host>/<key>`. */
    forcePathStyle: z.boolean().default(false),
    /**
     * `chain`: omit both keys, or leave both empty, to use the AWS default credential chain.
     * `static`: both keys are required, so the driver never takes ambient credentials.
     */
    credentials: z.enum(['static', 'chain']).default('chain'),
    /** Omit both keys, or leave both empty, to use the AWS default credential chain. */
    accessKeyId: optionalKey,
    secretAccessKey: optionalKey,
    sessionToken: z.string().min(1).optional(),
    /** The part size of a multipart upload of a stream, at least 5 MiB. */
    partSize: z.number().int().min(MIN_PART_SIZE).default(8 * 1024 * 1024),
    /** The connect timeout, and the longest time that a request socket stays silent, in milliseconds. */
    timeoutMs: z.number().int().positive().default(DEFAULT_STORAGE_TIMEOUT_MS),
    /** Python only: the chunk size of `get_stream` when the caller gives none. Default 1048576. */
    streamChunkBytes: z.number().int().positive().optional(),
  })
  .superRefine((c, ctx) => {
    // With `static`, parseS3Config throws `storage.s3.credentials` for a missing key instead.
    if (c.credentials !== 'static' && (c.accessKeyId === undefined) !== (c.secretAccessKey === undefined)) {
      const path = c.accessKeyId === undefined ? 'accessKeyId' : 'secretAccessKey';
      ctx.addIssue({ code: 'custom', path: [path], message: 'give accessKeyId and secretAccessKey together' });
    }
  });
export type S3Config = z.infer<typeof s3Config>;

/** The capabilities of the `s3` driver. */
export const S3_CAPABILITIES = ['presign', 'multipart', 'copyServerSide', 'stream', 'conditionalPut'];

/** Parses the config of the `s3` driver. `credentials: static` without both keys throws `storage.s3.credentials`. */
export function parseS3Config(cfg: Record<string, unknown>): S3Config {
  const config = s3Config.parse(cfg);
  if (config.credentials === 'static' && (config.accessKeyId === undefined || config.secretAccessKey === undefined)) {
    const key = config.accessKeyId === undefined ? 'accessKeyId' : 'secretAccessKey';
    throw new LaunchwrightError(
      'storage.s3.credentials',
      `credentials "static" needs accessKeyId and secretAccessKey, and ${key} is empty. Give both keys, or set credentials "chain" to use the AWS credential chain.`,
      { context: { key } },
    );
  }
  return config;
}

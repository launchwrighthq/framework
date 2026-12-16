import { Readable } from 'node:stream';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  type HeadObjectCommandOutput,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
  UploadPartCopyCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BaseDriver, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { alreadyExists, notFound, toBytes } from '../../services/body.mts';
import { assertExpiresIn, assertKey, assertPrefix } from '../../services/keys.mts';
import { parseS3Config, S3_CAPABILITIES, type S3Config } from '../../services/s3-config.mts';
import {
  STORAGE_SPEC_VERSION,
  type CopyOptions,
  type ObjectInfo,
  type PresignOptions,
  type PutOptions,
  type StorageBody,
  type StorageDriver,
} from './contract.mts';

/** The largest source of one CopyObject (S3 limit). A larger source is copied in parts. */
export const COPY_LIMIT = 5 * 1024 ** 3;
/** The part size of a copy above `COPY_LIMIT`. It grows when the parts would pass 10000. */
export const COPY_PART_SIZE = 512 * 1024 ** 2;
const MAX_PARTS = 10_000;

export { type S3Config, s3Config } from '../../services/s3-config.mts';

/**
 * The S3 client of a config. Checksums are only sent when an operation needs them, so the
 * presigned URLs equal the Python driver's URLs and S3-compatible services accept every request.
 * The request handler fails a connect, or a socket silent for `timeoutMs`, with a `TimeoutError`.
 */
export function s3ClientFor(config: S3Config): S3Client {
  const opts: S3ClientConfig = {
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: { connectionTimeout: config.timeoutMs, socketTimeout: config.timeoutMs },
    ...(config.endpoint !== undefined ? { endpoint: config.endpoint } : {}),
    ...(config.accessKeyId !== undefined && config.secretAccessKey !== undefined
      ? {
          credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey,
            ...(config.sessionToken !== undefined ? { sessionToken: config.sessionToken } : {}),
          },
        }
      : {}),
  };
  const client = new S3Client(opts);
  // The SDK adds `x-id=<Operation>` to the query. botocore does not, so it is removed before signing.
  client.middlewareStack.add(
    (next) => async (args) => {
      const request = args.request as { query?: Record<string, unknown> };
      if (request.query) delete request.query['x-id'];
      return next(args);
    },
    { step: 'build', name: 'launchwrightDropXId' },
  );
  return client;
}

interface AwsError {
  name?: string;
  Code?: string;
  $metadata?: { httpStatusCode?: number };
}

function statusOf(err: unknown): number | undefined {
  return (err as AwsError | undefined)?.$metadata?.httpStatusCode;
}

function isNotFound(err: unknown): boolean {
  const e = err as AwsError | undefined;
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.Code === 'NoSuchKey' || statusOf(err) === 404;
}

function requestError(op: string, key: string, cause: unknown): LaunchwrightError {
  const e = cause as AwsError | undefined;
  return new LaunchwrightError('storage.s3.request', `S3 ${op} of "${key}" failed: ${e?.name ?? 'error'}`, {
    cause,
    context: { op, key, status: e?.$metadata?.httpStatusCode },
  });
}

function stripQuotes(etag: string | undefined): string | undefined {
  return etag?.replace(/^"|"$/g, '');
}

/** An S3 key in a `CopySource` value: each segment URL-encoded. */
function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

/** AWS S3 and S3-compatible stores through `@aws-sdk/client-s3`. */
export class S3StorageDriver extends BaseDriver implements StorageDriver {
  readonly config: S3Config;
  readonly client: S3Client;
  private readonly clock: () => Date;

  constructor(cfg: Record<string, unknown>, deps: { client?: S3Client; clock?: () => Date } = {}) {
    super('s3', STORAGE_SPEC_VERSION, S3_CAPABILITIES);
    this.config = parseS3Config(cfg);
    this.client = deps.client ?? s3ClientFor(this.config);
    this.clock = deps.clock ?? (() => systemClock.date());
  }

  async put(key: string, body: StorageBody, opts: PutOptions = {}): Promise<void> {
    assertKey(key);
    const params = {
      Bucket: this.config.bucket,
      Key: key,
      ...(opts.contentType !== undefined ? { ContentType: opts.contentType } : {}),
      ...(opts.cacheControl !== undefined ? { CacheControl: opts.cacheControl } : {}),
      ...(opts.metadata !== undefined ? { Metadata: opts.metadata } : {}),
      ...(opts.providerOptions?.s3 ?? {}),
    };
    try {
      if (opts.ifAbsent === true) {
        // One PutObject with `If-None-Match: *`: S3 writes it only when no object has the key.
        await this.client.send(new PutObjectCommand({ ...params, Body: await toBytes(body), IfNoneMatch: '*' }));
      } else if (body instanceof Readable) {
        // A stream of unknown length goes up in parts; a small stream becomes one PutObject.
        await new Upload({ client: this.client, params: { ...params, Body: body }, partSize: this.config.partSize, queueSize: 4 }).done();
      } else {
        await this.client.send(new PutObjectCommand({ ...params, Body: await toBytes(body) }));
      }
    } catch (cause) {
      if (cause instanceof LaunchwrightError) throw cause;
      // 412: the key exists. 409 ConditionalRequestConflict: another conditional write of the key is in flight.
      if (opts.ifAbsent === true && (statusOf(cause) === 412 || statusOf(cause) === 409)) throw alreadyExists(key, this.name);
      throw requestError('PutObject', key, cause);
    }
  }

  async get(key: string): Promise<Readable | null> {
    assertKey(key);
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
      const body: unknown = out.Body;
      if (body instanceof Readable) return body;
      if (body instanceof Uint8Array || typeof body === 'string') return Readable.from([Buffer.from(body)]);
      throw new LaunchwrightError('storage.s3.body', `S3 GetObject of "${key}" gave no readable body`, { context: { key } });
    } catch (cause) {
      if (cause instanceof LaunchwrightError) throw cause;
      if (isNotFound(cause)) return null;
      throw requestError('GetObject', key, cause);
    }
  }

  /** The GetObject body as it arrives: `get` already gives the SDK body stream. */
  async getStream(key: string): Promise<Readable | null> {
    return this.get(key);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    assertKey(key);
    try {
      const out = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }));
      const etag = stripQuotes(out.ETag);
      return {
        key,
        size: out.ContentLength ?? 0,
        ...(out.ContentType !== undefined ? { contentType: out.ContentType } : {}),
        ...(etag !== undefined ? { etag } : {}),
        ...(out.LastModified !== undefined ? { lastModified: out.LastModified } : {}),
        ...(out.Metadata !== undefined ? { metadata: out.Metadata } : {}),
      };
    } catch (cause) {
      if (isNotFound(cause)) return null;
      throw requestError('HeadObject', key, cause);
    }
  }

  async delete(key: string): Promise<void> {
    assertKey(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
    } catch (cause) {
      if (isNotFound(cause)) return;
      throw requestError('DeleteObject', key, cause);
    }
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertPrefix(prefix, true);
    let deleted = 0;
    let token: string | undefined;
    do {
      let page;
      try {
        page = await this.client.send(
          new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }),
        );
      } catch (cause) {
        throw requestError('ListObjectsV2', prefix, cause);
      }
      const keys = (page.Contents ?? []).map((o) => o.Key).filter((k): k is string => k !== undefined);
      if (keys.length > 0) {
        let out;
        try {
          out = await this.client.send(
            new DeleteObjectsCommand({ Bucket: this.config.bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
          );
        } catch (cause) {
          throw requestError('DeleteObjects', prefix, cause);
        }
        const errors = out.Errors ?? [];
        if (errors.length > 0) {
          throw new LaunchwrightError('storage.s3.request', `S3 DeleteObjects under "${prefix}" failed for ${errors.length} keys`, {
            context: { prefix, keys: errors.map((e) => e.Key), codes: errors.map((e) => e.Code) },
          });
        }
        deleted += keys.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  }

  /**
   * A server-side copy. With `opts.checksum` (default true), the store computes a SHA-256 of the
   * target. `opts.metadata` or `opts.contentType` replaces that header (`MetadataDirective`
   * `REPLACE`). The other one and the cache control come from the HeadObject of the source. A
   * source above `COPY_LIMIT` is copied in parts. Its SHA-256 is one per part (`COMPOSITE`), not a
   * SHA-256 of the whole object.
   */
  async copy(from: string, to: string, opts: CopyOptions = {}): Promise<void> {
    assertKey(from);
    assertKey(to);
    const source = `${this.config.bucket}/${encodeKey(from)}`;
    try {
      const info = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: from }));
      const contentType = opts.contentType ?? info.ContentType;
      if ((info.ContentLength ?? 0) > COPY_LIMIT) {
        const target = { ...info, ContentType: contentType, Metadata: opts.metadata ?? info.Metadata ?? {} };
        await this.copyParts(source, from, to, target, opts.checksum !== false);
        return;
      }
      const replace =
        opts.metadata === undefined && opts.contentType === undefined
          ? {}
          : {
              MetadataDirective: 'REPLACE' as const,
              Metadata: opts.metadata ?? info.Metadata ?? {},
              ...(contentType !== undefined ? { ContentType: contentType } : {}),
              ...(info.CacheControl !== undefined ? { CacheControl: info.CacheControl } : {}),
            };
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.config.bucket,
          Key: to,
          CopySource: source,
          ...replace,
          ...(opts.checksum === false ? {} : { ChecksumAlgorithm: 'SHA256' as const }),
        }),
      );
    } catch (cause) {
      if (cause instanceof LaunchwrightError) throw cause;
      if (isNotFound(cause)) throw notFound(from, this.name);
      throw requestError('CopyObject', from, cause);
    }
  }

  /**
   * UploadPartCopy in byte ranges. Each part asks for the source ETag of the HeadObject, so a
   * source that changes during the copy fails the copy. With `checksum`, the store computes a
   * SHA-256 of each part, and the complete request names each part SHA-256.
   */
  private async copyParts(source: string, from: string, to: string, info: HeadObjectCommandOutput, checksum: boolean): Promise<void> {
    const size = info.ContentLength ?? 0;
    const part = Math.max(COPY_PART_SIZE, Math.ceil(size / MAX_PARTS));
    const target = { Bucket: this.config.bucket, Key: to };
    const created = await this.client.send(
      new CreateMultipartUploadCommand({
        ...target,
        ...(info.ContentType !== undefined ? { ContentType: info.ContentType } : {}),
        ...(info.CacheControl !== undefined ? { CacheControl: info.CacheControl } : {}),
        Metadata: info.Metadata ?? {},
        ...(checksum ? { ChecksumAlgorithm: 'SHA256' as const } : {}),
      }),
    );
    if (created.UploadId === undefined) {
      throw new LaunchwrightError('storage.s3.request', `S3 CreateMultipartUpload of "${to}" gave no upload id`, { context: { op: 'CreateMultipartUpload', key: to } });
    }
    const upload = { ...target, UploadId: created.UploadId };
    try {
      const parts = [];
      for (let start = 0, number = 1; start < size; start += part, number += 1) {
        const out = await this.client.send(
          new UploadPartCopyCommand({
            ...upload,
            PartNumber: number,
            CopySource: source,
            ...(info.ETag !== undefined ? { CopySourceIfMatch: info.ETag } : {}),
            CopySourceRange: `bytes=${start}-${Math.min(start + part, size) - 1}`,
          }),
        );
        const sha256 = out.CopyPartResult?.ChecksumSHA256;
        parts.push({ PartNumber: number, ETag: out.CopyPartResult?.ETag, ...(sha256 !== undefined ? { ChecksumSHA256: sha256 } : {}) });
      }
      await this.client.send(new CompleteMultipartUploadCommand({ ...upload, MultipartUpload: { Parts: parts } }));
    } catch (cause) {
      try {
        await this.client.send(new AbortMultipartUploadCommand(upload));
      } catch (abort) {
        throw requestError('AbortMultipartUpload', to, abort);
      }
      throw requestError('UploadPartCopy', from, cause);
    }
  }

  async *list(prefix: string): AsyncIterable<ObjectInfo> {
    assertPrefix(prefix);
    let token: string | undefined;
    do {
      let page;
      try {
        page = await this.client.send(
          new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }),
        );
      } catch (cause) {
        throw requestError('ListObjectsV2', prefix, cause);
      }
      for (const o of page.Contents ?? []) {
        if (o.Key === undefined) continue;
        const etag = stripQuotes(o.ETag);
        yield {
          key: o.Key,
          size: o.Size ?? 0,
          ...(etag !== undefined ? { etag } : {}),
          ...(o.LastModified !== undefined ? { lastModified: o.LastModified } : {}),
        };
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  /**
   * A SigV4 query-signed URL. The payload is unsigned and only `host` is signed, plus
   * `content-type` for a PUT with a content type. The Python driver gives the same URL.
   */
  async presign(key: string, opts: PresignOptions): Promise<string> {
    assertKey(key);
    assertExpiresIn(opts.expiresIn);
    const contentType = opts.method === 'PUT' ? opts.contentType : undefined;
    const command =
      opts.method === 'GET'
        ? new GetObjectCommand({ Bucket: this.config.bucket, Key: key })
        : new PutObjectCommand({ Bucket: this.config.bucket, Key: key, ...(contentType !== undefined ? { ContentType: contentType } : {}) });
    const sha = new Set(['x-amz-content-sha256']);
    try {
      return await getSignedUrl(this.client, command, {
        expiresIn: opts.expiresIn,
        signingDate: this.clock(),
        unsignableHeaders: sha,
        unhoistableHeaders: sha,
        ...(contentType !== undefined ? { signableHeaders: new Set(['content-type']) } : {}),
      });
    } catch (cause) {
      throw requestError('presign', key, cause);
    }
  }
}

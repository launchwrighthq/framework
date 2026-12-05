import { Readable } from 'node:stream';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  UploadPartCopyCommand,
} from '@aws-sdk/client-s3';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import { COPY_LIMIT, COPY_PART_SIZE, S3StorageDriver } from '../../../../src/drivers/storage/s3.mts';
import { emulateS3, s3Mock } from '../../../support/emulators.mts';

const CFG = { bucket: 'media', region: 'eu-central-1', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-for-tests' };

describe('s3 driver requests', () => {
  beforeEach(() => {
    emulateS3(2);
  });

  it('sends the content type, the cache control, the metadata and the s3 provider options', async () => {
    const d = new S3StorageDriver(CFG);
    await d.put('t1/a.jpg', 'x', {
      contentType: 'image/jpeg',
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: { owner: 'u1' },
      providerOptions: { s3: { StorageClass: 'STANDARD_IA' }, bunny: { Ignored: 'yes' } },
    });
    const [call] = s3Mock.commandCalls(PutObjectCommand);
    expect(call?.args[0].input).toMatchObject({
      Bucket: 'media',
      Key: 't1/a.jpg',
      ContentType: 'image/jpeg',
      CacheControl: 'public, max-age=31536000, immutable',
      Metadata: { owner: 'u1' },
      StorageClass: 'STANDARD_IA',
    });
    expect(call?.args[0].input).not.toHaveProperty('Ignored');
  });

  it('uploads a stream through the multipart uploader', async () => {
    const d = new S3StorageDriver(CFG);
    await d.put('t1/s.bin', Readable.from([Buffer.from('a'), Buffer.from('b')]), { contentType: 'application/octet-stream' });
    const [call] = s3Mock.commandCalls(PutObjectCommand);
    expect(call?.args[0].input).toMatchObject({ Key: 't1/s.bin', ContentType: 'application/octet-stream' });
    expect(d.supports('multipart')).toBe(true);
  });

  it('copies with an encoded CopySource on the server and asks for a SHA-256', async () => {
    const d = new S3StorageDriver(CFG);
    await d.put('t1/a-b_c.txt', 'v');
    await d.copy('t1/a-b_c.txt', 't1/copy.txt');
    expect(s3Mock.commandCalls(CopyObjectCommand)[0]?.args[0].input).toEqual({
      Bucket: 'media',
      Key: 't1/copy.txt',
      CopySource: 'media/t1/a-b_c.txt',
      ChecksumAlgorithm: 'SHA256',
    });
    expect(s3Mock.commandCalls(GetObjectCommand)).toHaveLength(0);
  });

  it('copies without a checksum request and replaces the metadata with the source content type', async () => {
    const d = new S3StorageDriver(CFG);
    await d.put('t1/a.txt', 'v', { contentType: 'text/plain', metadata: { owner: 'a' } });
    await d.copy('t1/a.txt', 't1/b.txt', { metadata: { owner: 'b' }, checksum: false });
    expect(s3Mock.commandCalls(CopyObjectCommand)[0]?.args[0].input).toEqual({
      Bucket: 'media',
      Key: 't1/b.txt',
      CopySource: 'media/t1/a.txt',
      MetadataDirective: 'REPLACE',
      Metadata: { owner: 'b' },
      ContentType: 'text/plain',
    });
  });

  it('copies with a content type and keeps the metadata and cache control of the source', async () => {
    const d = new S3StorageDriver(CFG);
    await d.put('t1/a.txt', 'v', { contentType: 'text/plain', cacheControl: 'no-cache', metadata: { owner: 'a' } });
    await d.copy('t1/a.txt', 't1/b.md', { contentType: 'text/markdown' });
    expect(s3Mock.commandCalls(CopyObjectCommand)[0]?.args[0].input).toEqual({
      Bucket: 'media',
      Key: 't1/b.md',
      CopySource: 'media/t1/a.txt',
      MetadataDirective: 'REPLACE',
      Metadata: { owner: 'a' },
      ContentType: 'text/markdown',
      CacheControl: 'no-cache',
      ChecksumAlgorithm: 'SHA256',
    });
  });

  it('gives the content type to the part copy above the copy limit', async () => {
    const d = new S3StorageDriver(CFG);
    s3Mock.on(HeadObjectCommand).resolves({ ContentLength: COPY_LIMIT + 1, ETag: '"src"', ContentType: 'video/mp4', Metadata: { owner: 'u1' } });
    s3Mock.on(CreateMultipartUploadCommand).resolves({ UploadId: 'u1' });
    s3Mock.on(UploadPartCopyCommand).callsFake(async (input) => ({ CopyPartResult: { ETag: `"p${input.PartNumber}"` } }));
    s3Mock.on(CompleteMultipartUploadCommand).resolves({});
    await d.copy('t1/big.bin', 't1/copy.mov', { contentType: 'video/quicktime', checksum: false });
    expect(s3Mock.commandCalls(CreateMultipartUploadCommand)[0]?.args[0].input).toEqual({
      Bucket: 'media',
      Key: 't1/copy.mov',
      ContentType: 'video/quicktime',
      Metadata: { owner: 'u1' },
    });
  });

  it('copies a source above the copy limit in ranged parts', async () => {
    const d = new S3StorageDriver(CFG);
    const size = COPY_LIMIT + 1;
    s3Mock
      .on(HeadObjectCommand)
      .resolves({ ContentLength: size, ETag: '"src"', ContentType: 'video/mp4', CacheControl: 'no-cache', Metadata: { owner: 'u1' } });
    s3Mock.on(CreateMultipartUploadCommand).resolves({ UploadId: 'u1' });
    s3Mock.on(UploadPartCopyCommand).callsFake(async (input) => ({ CopyPartResult: { ETag: `"p${input.PartNumber}"` } }));
    s3Mock.on(CompleteMultipartUploadCommand).resolves({});
    await d.copy('t1/big.bin', 't1/copy.bin', { checksum: false });
    expect(s3Mock.commandCalls(CopyObjectCommand)).toHaveLength(0);
    expect(s3Mock.commandCalls(CreateMultipartUploadCommand)[0]?.args[0].input).toEqual({
      Bucket: 'media',
      Key: 't1/copy.bin',
      ContentType: 'video/mp4',
      CacheControl: 'no-cache',
      Metadata: { owner: 'u1' },
    });
    const starts = Array.from({ length: Math.ceil(size / COPY_PART_SIZE) }, (_, i) => i * COPY_PART_SIZE);
    expect(s3Mock.commandCalls(UploadPartCopyCommand).map((c) => c.args[0].input)).toEqual(
      starts.map((start, i) => ({
        Bucket: 'media',
        Key: 't1/copy.bin',
        UploadId: 'u1',
        PartNumber: i + 1,
        CopySource: 'media/t1/big.bin',
        CopySourceIfMatch: '"src"',
        CopySourceRange: `bytes=${start}-${Math.min(start + COPY_PART_SIZE, size) - 1}`,
      })),
    );
    expect(s3Mock.commandCalls(CompleteMultipartUploadCommand)[0]?.args[0].input.MultipartUpload?.Parts).toEqual(
      starts.map((_, i) => ({ PartNumber: i + 1, ETag: `"p${i + 1}"` })),
    );
  });

  it('asks for SHA-256 part checksums in a copy above the copy limit', async () => {
    const d = new S3StorageDriver(CFG);
    const size = COPY_LIMIT + 1;
    s3Mock.on(HeadObjectCommand).resolves({ ContentLength: size, ETag: '"src"' });
    s3Mock.on(CreateMultipartUploadCommand).resolves({ UploadId: 'u1' });
    s3Mock
      .on(UploadPartCopyCommand)
      .callsFake(async (input) => ({ CopyPartResult: { ETag: `"p${input.PartNumber}"`, ChecksumSHA256: `sha-${input.PartNumber}` } }));
    s3Mock.on(CompleteMultipartUploadCommand).resolves({});
    await d.copy('t1/big.bin', 't1/copy.bin');
    expect(s3Mock.commandCalls(CreateMultipartUploadCommand)[0]?.args[0].input).toEqual({
      Bucket: 'media',
      Key: 't1/copy.bin',
      Metadata: {},
      ChecksumAlgorithm: 'SHA256',
    });
    const numbers = Array.from({ length: Math.ceil(size / COPY_PART_SIZE) }, (_, i) => i + 1);
    expect(s3Mock.commandCalls(CompleteMultipartUploadCommand)[0]?.args[0].input.MultipartUpload?.Parts).toEqual(
      numbers.map((n) => ({ PartNumber: n, ETag: `"p${n}"`, ChecksumSHA256: `sha-${n}` })),
    );
  });

  it('aborts the part copy when a part fails', async () => {
    const d = new S3StorageDriver(CFG);
    s3Mock.on(HeadObjectCommand).resolves({ ContentLength: COPY_LIMIT + 1, ETag: '"src"' });
    s3Mock.on(CreateMultipartUploadCommand).resolves({ UploadId: 'u1' });
    const failed = Object.assign(new Error('Precondition Failed'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
    s3Mock.on(UploadPartCopyCommand).rejects(failed);
    s3Mock.on(AbortMultipartUploadCommand).resolves({});
    await expect(d.copy('t1/big.bin', 't1/copy.bin')).rejects.toMatchObject({ code: 'storage.s3.request', context: { op: 'UploadPartCopy' } });
    expect(s3Mock.commandCalls(AbortMultipartUploadCommand)[0]?.args[0].input).toEqual({ Bucket: 'media', Key: 't1/copy.bin', UploadId: 'u1' });
  });

  it('deletes a prefix in one DeleteObjects call per list page', async () => {
    const d = new S3StorageDriver(CFG);
    for (const k of ['p/1', 'p/2', 'p/3', 'q/4']) await d.put(k, 'v');
    expect(await d.deletePrefix('p/')).toBe(3);
    expect(s3Mock.commandCalls(ListObjectsV2Command).length).toBeGreaterThanOrEqual(2);
    expect(s3Mock.commandCalls(DeleteObjectsCommand).map((c) => c.args[0].input.Delete?.Objects?.length)).toEqual([2, 1]);
  });

  it('throws storage.s3.request when DeleteObjects reports errors', async () => {
    const d = new S3StorageDriver(CFG);
    await d.put('p/1', 'v');
    s3Mock.on(DeleteObjectsCommand).resolves({ Errors: [{ Key: 'p/1', Code: 'AccessDenied' }] });
    await expect(d.deletePrefix('p/')).rejects.toMatchObject({ code: 'storage.s3.request', context: { keys: ['p/1'] } });
  });

  it('wraps an SDK failure in LaunchwrightError with the cause and no secret', async () => {
    const d = new S3StorageDriver(CFG);
    const denied = Object.assign(new Error('Access Denied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } });
    s3Mock.on(GetObjectCommand).rejects(denied);
    const err = await d.get('t1/a.jpg').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'storage.s3.request', context: { status: 403 } });
    expect((err as Error).cause).toBe(denied);
    expect((err as Error).message).not.toContain('secret-for-tests');
  });

  it('refuses half a key pair with the name of the missing key', () => {
    expect(() => new S3StorageDriver({ bucket: 'b', accessKeyId: 'AKID' })).toThrow(/secretAccessKey/);
  });

  it('reads an empty key pair as the default credential chain', () => {
    const d = new S3StorageDriver({ bucket: 'b', accessKeyId: '', secretAccessKey: '' });
    expect([d.config.accessKeyId, d.config.secretAccessKey]).toEqual([undefined, undefined]);
    expect(d.config.credentials).toBe('chain');
  });

  it('refuses static credentials with an empty key and names that key', () => {
    const cases: [Record<string, string>, string][] = [
      [{}, 'accessKeyId'],
      [{ accessKeyId: '', secretAccessKey: '' }, 'accessKeyId'],
      [{ accessKeyId: 'AKID', secretAccessKey: '' }, 'secretAccessKey'],
      [{ accessKeyId: '', secretAccessKey: 'secret' }, 'accessKeyId'],
    ];
    for (const [keys, missing] of cases) {
      expect(() => new S3StorageDriver({ bucket: 'b', credentials: 'static', ...keys }), JSON.stringify(keys)).toThrow(
        expect.objectContaining({ code: 'storage.s3.credentials', context: { key: missing } }),
      );
    }
  });

  it('builds a client with static credentials and both keys', async () => {
    const d = new S3StorageDriver({ ...CFG, credentials: 'static' });
    const creds = await (d.client.config.credentials as () => Promise<{ accessKeyId: string }>)();
    expect(creds.accessKeyId).toBe(CFG.accessKeyId);
  });

  it('refuses a credentials mode other than static or chain', () => {
    expect(() => new S3StorageDriver({ ...CFG, credentials: 'ambient' })).toThrow(/credentials/);
  });
});

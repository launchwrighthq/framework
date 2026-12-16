import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { sdkStreamMixin } from '@smithy/util-stream';
import { mockClient } from 'aws-sdk-client-mock';
import { readAll } from '../../src/index.mts';

export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');
export const readFixture = <T,>(name: string): T => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as T;

interface S3Object {
  bytes: Buffer;
  contentType?: string;
  cacheControl?: string;
  metadata?: Record<string, string>;
  lastModified: Date;
}

async function bytesOf(body: unknown): Promise<Buffer> {
  if (body instanceof Readable) return readAll(body);
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body);
  throw new Error(`unexpected S3 body ${typeof body}`);
}

/** The S3 mock: one in-memory bucket behind `aws-sdk-client-mock`. The SDK's HTTP layer is never used. */
export const s3Mock = mockClient(S3Client);

/** Resets the mock and serves an empty bucket. `pageSize` forces ListObjectsV2 pagination. */
export function emulateS3(pageSize = 1000): Map<string, S3Object> {
  const store = new Map<string, S3Object>();
  s3Mock.reset();
  const missing = () => new NoSuchKey({ message: 'The specified key does not exist.', $metadata: { httpStatusCode: 404 } });
  s3Mock.on(PutObjectCommand).callsFake(async (input) => {
    const bytes = await bytesOf(input.Body);
    // The SDK error of the 412 that S3 gives to `If-None-Match: *` on a key that exists (fixtures/s3/conditional-put.json).
    if (input.IfNoneMatch === '*' && store.has(input.Key)) {
      throw new S3ServiceException({ name: 'PreconditionFailed', $fault: 'client', message: 'At least one of the pre-conditions you specified did not hold', $metadata: { httpStatusCode: 412 } });
    }
    store.set(input.Key, {
      bytes,
      contentType: input.ContentType,
      cacheControl: input.CacheControl,
      metadata: input.Metadata,
      lastModified: new Date('2026-01-02T03:04:05Z'),
    });
    return { ETag: '"etag"', $metadata: { httpStatusCode: 200 } };
  });
  s3Mock.on(GetObjectCommand).callsFake(async (input) => {
    const o = store.get(input.Key);
    if (!o) throw missing();
    return { Body: sdkStreamMixin(Readable.from([o.bytes])), ContentLength: o.bytes.length, ContentType: o.contentType };
  });
  s3Mock.on(HeadObjectCommand).callsFake(async (input) => {
    const o = store.get(input.Key);
    if (!o) throw new NotFound({ message: 'Not Found', $metadata: { httpStatusCode: 404 } });
    return {
      ContentLength: o.bytes.length,
      ContentType: o.contentType,
      CacheControl: o.cacheControl,
      ETag: '"etag"',
      LastModified: o.lastModified,
      Metadata: o.metadata,
    };
  });
  s3Mock.on(DeleteObjectCommand).callsFake(async (input) => {
    store.delete(input.Key);
    return { $metadata: { httpStatusCode: 204 } };
  });
  s3Mock.on(DeleteObjectsCommand).callsFake(async (input) => {
    for (const o of input.Delete.Objects) store.delete(o.Key);
    return { Deleted: [], $metadata: { httpStatusCode: 200 } };
  });
  s3Mock.on(CopyObjectCommand).callsFake(async (input) => {
    const source = decodeURIComponent(String(input.CopySource).slice(String(input.Bucket).length + 1));
    const o = store.get(source);
    if (!o) throw missing();
    const replace =
      input.MetadataDirective === 'REPLACE' ? { metadata: input.Metadata, contentType: input.ContentType, cacheControl: input.CacheControl } : {};
    store.set(input.Key, { ...o, ...replace, bytes: Buffer.from(o.bytes) });
    return { CopyObjectResult: { ETag: '"etag"' } };
  });
  s3Mock.on(ListObjectsV2Command).callsFake(async (input) => {
    // As in S3, the continuation token points after the last key of the page, so a delete between pages is safe.
    const after = input.ContinuationToken ? Buffer.from(String(input.ContinuationToken), 'base64').toString() : '';
    const keys = [...store.keys()].filter((k) => k.startsWith(input.Prefix ?? '') && k > after).sort();
    const page = keys.slice(0, pageSize);
    const more = pageSize < keys.length;
    return {
      Contents: page.map((Key) => ({ Key, Size: store.get(Key)?.bytes.length, ETag: '"etag"', LastModified: store.get(Key)?.lastModified })),
      IsTruncated: more,
      ...(more ? { NextContinuationToken: Buffer.from(page.at(-1) ?? '').toString('base64') } : {}),
      KeyCount: page.length,
    };
  });
  return store;
}

interface BunnyResponses {
  put: { status: number; body: unknown };
  delete: { status: number; body: unknown };
  notFound: { status: number; body: unknown };
  unauthorized: { status: number; body: unknown };
  list: { status: number; body: Array<Record<string, unknown>> };
}

export const BUNNY = readFixture<BunnyResponses>('bunny/responses.json');

export interface BunnyCall {
  method: string;
  url: string;
  headers: Record<string, string>;
}

/**
 * A fetch that answers as the Bunny Storage API does, from the recorded responses.
 * It keeps the files in memory and records each call.
 */
export function emulateBunny(opts: { zone: string; accessKey: string; host?: string }) {
  const host = opts.host ?? 'https://storage.bunnycdn.com';
  const files = new Map<string, { bytes: Buffer; contentType: string }>();
  const calls: BunnyCall[] = [];
  const json = (r: { status: number; body: unknown }) =>
    new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  const template = BUNNY.list.body.find((e) => e.IsDirectory === false) as Record<string, unknown>;

  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({ method, url, headers });
    if (headers.accesskey !== opts.accessKey) return json(BUNNY.unauthorized);
    const zoneBase = `${host}/${opts.zone}/`;
    if (!url.startsWith(zoneBase)) return json(BUNNY.notFound);
    const path = decodeURIComponent(url.slice(zoneBase.length));
    if (method === 'PUT') {
      const body = init.body;
      let bytes: Buffer;
      if (body instanceof ReadableStream) bytes = await readAll(Readable.fromWeb(body as never));
      else bytes = Buffer.from(body as Uint8Array);
      files.set(path, { bytes, contentType: headers['content-type'] ?? 'application/octet-stream' });
      return json(BUNNY.put);
    }
    if (method === 'DELETE') {
      if (!files.delete(path)) return json(BUNNY.notFound);
      return json(BUNNY.delete);
    }
    if (method === 'GET' && (path === '' || path.endsWith('/'))) {
      const names = new Map<string, Record<string, unknown>>();
      for (const [key, f] of files) {
        if (!key.startsWith(path)) continue;
        const rest = key.slice(path.length);
        const slash = rest.indexOf('/');
        const name = slash === -1 ? rest : rest.slice(0, slash);
        names.set(name, {
          ...template,
          Path: `/${opts.zone}/${path}`,
          ObjectName: name,
          IsDirectory: slash !== -1,
          Length: slash === -1 ? f.bytes.length : 0,
          Checksum: slash === -1 ? template.Checksum : null,
        });
      }
      if (names.size === 0 && path !== '') return json(BUNNY.notFound);
      return json({ status: 200, body: [...names.values()] });
    }
    if (method === 'GET') {
      const f = files.get(path);
      if (!f) return json(BUNNY.notFound);
      return new Response(new Uint8Array(f.bytes), { status: 200, headers: { 'content-type': f.contentType } });
    }
    return json(BUNNY.notFound);
  };
  return { fetch: fetch as typeof globalThis.fetch, files, calls };
}

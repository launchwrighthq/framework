import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { S3StorageDriver } from '../../../../src/drivers/storage/s3.mts';
import { LocalStorageDriver, verifyLocalSignature } from '../../../../src/index.mts';
import { readFixture } from '../../../support/emulators.mts';

interface PresignCase {
  name: string;
  key: string;
  method: 'GET' | 'PUT';
  expiresIn: number;
  contentType?: string;
  url: string;
}
interface PresignFixture {
  now: string;
  credentials: Record<string, string>;
  localSigningKey: string;
  s3: Array<PresignCase & { config: Record<string, unknown> }>;
  local: Array<PresignCase & { baseUrl: string }>;
}

// The Python tests read the same file and must give the same URLs.
const F = readFixture<PresignFixture>('presign/cases.json');
const clock = () => new Date(F.now);
const SECRET = F.localSigningKey;
const opts = (c: PresignCase) => ({ method: c.method, expiresIn: c.expiresIn, ...(c.contentType ? { contentType: c.contentType } : {}) });

describe('s3 presign (fixed time and credentials)', () => {
  it('gives the URL of every shared s3 case', async () => {
    await sweep(F.s3, async (c) => {
      const d = new S3StorageDriver({ ...c.config, ...F.credentials }, { clock });
      expect(await d.presign(c.key, opts(c)), c.name).toBe(c.url);
    });
  });

  it('signs only host, plus content-type for a PUT with a content type', () => {
    for (const c of F.s3) {
      const signed = new URL(c.url).searchParams.get('X-Amz-SignedHeaders');
      expect(signed).toBe(c.contentType ? 'content-type;host' : 'host');
      expect(new URL(c.url).searchParams.has('x-id')).toBe(false);
    }
  });
});

describe('local presign', () => {
  it('gives the URL of every shared local case', async () => {
    await sweep(F.local, async (c) => {
      const d = new LocalStorageDriver({ root: '/tmp/lw-unused', baseUrl: c.baseUrl, signingKey: SECRET }, { clock });
      expect(await d.presign(c.key, opts(c)), c.name).toBe(c.url);
    });
  });
});

describe('verifyLocalSignature', () => {
  const get = F.local[0] as PresignCase;
  const put = F.local[1] as PresignCase;
  const before = new Date(F.now);

  it('gives the grant of a valid URL', () => {
    expect(verifyLocalSignature(get.url, get.key, { secret: SECRET, now: before })).toEqual({
      key: get.key,
      method: 'GET',
      expiresAt: new Date(before.getTime() + 900_000),
    });
    expect(verifyLocalSignature(put.url, put.key, { secret: SECRET, method: 'PUT', now: before })).toMatchObject({
      method: 'PUT',
      contentType: 'image/svg+xml',
    });
  });

  it('refuses an expired URL', () => {
    const after = new Date(before.getTime() + 901_000);
    expect(verifyLocalSignature(get.url, get.key, { secret: SECRET, now: after })).toBeNull();
  });

  it('refuses another key, another method, another secret and a changed parameter', () => {
    expect(verifyLocalSignature(get.url, 't1/media/42/other.jpg', { secret: SECRET, now: before })).toBeNull();
    expect(verifyLocalSignature(get.url, get.key, { secret: SECRET, method: 'PUT', now: before })).toBeNull();
    expect(verifyLocalSignature(get.url, get.key, { secret: `${SECRET}x`, now: before })).toBeNull();
    const longer = get.url.replace(/X-Lw-Expires=(\d+)/, (_m, n) => `X-Lw-Expires=${Number(n) + 3600}`);
    expect(verifyLocalSignature(longer, get.key, { secret: SECRET, now: before })).toBeNull();
    const asPut = get.url.replace('X-Lw-Method=GET', 'X-Lw-Method=PUT');
    expect(verifyLocalSignature(asPut, get.key, { secret: SECRET, now: before })).toBeNull();
    const otherType = put.url.replace('image%2Fsvg%2Bxml', 'text%2Fhtml');
    expect(verifyLocalSignature(otherType, put.key, { secret: SECRET, now: before })).toBeNull();
  });

  it('is what the driver verify method uses', async () => {
    const d = new LocalStorageDriver({ root: '/tmp/lw-unused', baseUrl: 'http://x.test/s', signingKey: SECRET });
    const url = await d.presign('t1/a.txt', { method: 'GET', expiresIn: 60 });
    expect(d.verify(url, 't1/a.txt')?.key).toBe('t1/a.txt');
    expect(d.verify(url, 't1/b.txt')).toBeNull();
  });
});

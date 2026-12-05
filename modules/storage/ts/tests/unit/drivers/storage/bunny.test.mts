import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { BunnyStorageDriver, readText } from '../../../../src/index.mts';
import { BUNNY, emulateBunny } from '../../../support/emulators.mts';

const ZONE = 'lw-test';
const KEY = 'zone-password';

function driver(region?: string) {
  const host = region && region !== 'de' ? `https://${region}.storage.bunnycdn.com` : undefined;
  const bunny = emulateBunny({ zone: ZONE, accessKey: KEY, ...(host ? { host } : {}) });
  const d = new BunnyStorageDriver({ zone: ZONE, accessKey: KEY, ...(region ? { region } : {}) }, { fetch: bunny.fetch });
  return { d, bunny };
}

describe('bunny driver requests', () => {
  it('sends PUT to <region>.storage.bunnycdn.com/<zone>/<path> with AccessKey and a SHA-256 checksum', async () => {
    const { d, bunny } = driver('ny');
    await d.put('t1/media/cover.jpg', 'jpeg-bytes', { contentType: 'image/jpeg' });
    expect(bunny.calls[0]).toMatchObject({
      method: 'PUT',
      url: 'https://ny.storage.bunnycdn.com/lw-test/t1/media/cover.jpg',
      headers: {
        accesskey: KEY,
        'content-type': 'image/jpeg',
        checksum: '0111DBC398B94EACDA6759809C050530868EE7E313B3381C2F95CE8B55331C50',
      },
    });
  });

  it('uses storage.bunnycdn.com for the default region', async () => {
    const { d, bunny } = driver();
    await d.put('t1/a.txt', 'x');
    expect(bunny.calls[0]?.url).toBe('https://storage.bunnycdn.com/lw-test/t1/a.txt');
  });

  it('reads head from the recorded directory listing', async () => {
    const listing = BUNNY.list;
    const d = new BunnyStorageDriver(
      { zone: ZONE, accessKey: KEY },
      { fetch: (async () => new Response(JSON.stringify(listing.body), { status: 200 })) as typeof fetch },
    );
    expect(await d.head('t1/media/cover.jpg')).toEqual({
      key: 't1/media/cover.jpg',
      size: 10,
      lastModified: new Date('2026-01-02T03:04:06.000Z'),
      etag: '0111DBC398B94EACDA6759809C050530868EE7E313B3381C2F95CE8B55331C50',
    });
    expect(await d.head('t1/media/42')).toBeNull();
  });

  it('copies through this process: one GET, then one PUT', async () => {
    const { d, bunny } = driver();
    await d.put('t1/src.txt', 'copy me');
    bunny.calls.length = 0;
    await d.copy('t1/src.txt', 't1/dst.txt');
    expect(bunny.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'GET /lw-test/t1/',
      'GET /lw-test/t1/src.txt',
      'PUT /lw-test/t1/dst.txt',
    ]);
    expect(await readText(await d.get('t1/dst.txt'))).toBe('copy me');
    expect(d.supports('copyServerSide')).toBe(false);
    expect(d.supports('presign')).toBe(false);
  });

  it('throws storage.bunny.request with the status and never the access key', async () => {
    const bunny = emulateBunny({ zone: ZONE, accessKey: 'another-password' });
    const d = new BunnyStorageDriver({ zone: ZONE, accessKey: KEY }, { fetch: bunny.fetch });
    const err = await d.put('t1/a.txt', 'x').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'storage.bunny.request', context: { status: 401 } });
    expect(JSON.stringify((err as { context: unknown }).context)).not.toContain(KEY);
    expect((err as Error).message).not.toContain(KEY);
  });

  it('refuses metadata, which Bunny cannot keep', async () => {
    const { d } = driver();
    await expect(d.put('t1/a.txt', 'x', { metadata: { a: 'b' } })).rejects.toMatchObject({ code: 'storage.option.unsupported' });
  });

  it('refuses a redirect and sends the AccessKey to no other host', async () => {
    const trap = await redirectTrap();
    const d = new BunnyStorageDriver({ zone: ZONE, accessKey: KEY, endpoint: trap.origin });
    await expect(d.get('t1/a.txt')).rejects.toMatchObject({ code: 'storage.bunny.redirect', context: { method: 'GET', path: 't1/a.txt', status: 302 } });
    expect(trap.reached).toEqual([]);
  });

  it('fails a request that gets no response within timeoutMs', async () => {
    const silent = (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const d = new BunnyStorageDriver({ zone: ZONE, accessKey: KEY, timeoutMs: 50 }, { fetch: silent as typeof fetch });
    await expect(d.head('t1/a.txt')).rejects.toMatchObject({ code: 'storage.bunny.request', context: { timeoutMs: 50 } });
  });
});

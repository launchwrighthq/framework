import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type ObjectInfo, readText, storageConfig, StorageManager, tenantStorage } from '../../../src/index.mts';

const templates = {
  'media.poster': { template: '{tenant}/{module}/{id}/poster.jpg', generation: true, visibility: 'public' },
  'media.upload': { template: '{tenant}/{id}/source.mp4', visibility: 'private' },
  'site.logo': { template: 'shared/{id}/logo.svg', visibility: 'public' },
};

function setup() {
  const plain = new StorageManager(storageConfig.parse({ default: 'fake', drivers: { fake: {} }, templates }), createContainer());
  const current: { tenant: string | undefined } = { tenant: 'ta' };
  const view = tenantStorage(plain, () => {
    if (current.tenant === undefined) throw new LaunchwrightError('db.tenant.missing', 'No tenant is bound here.');
    return current.tenant;
  });
  return { plain, view, current };
}

async function keys(items: AsyncIterable<ObjectInfo>): Promise<string[]> {
  const out: string[] = [];
  for await (const { key } of items) out.push(key);
  return out.sort();
}

describe('tenantStorage', () => {
  it('stores one key once per tenant, under the tenant in the plain store', async () => {
    const { plain, view, current } = setup();
    const files = view.driver();
    await files.put('a.txt', 'of ta');
    current.tenant = 'tb';
    expect(await files.get('a.txt')).toBeNull();
    await files.put('a.txt', 'of tb');
    expect(await readText(await plain.driver().get('ta/a.txt'))).toBe('of ta');
    expect(await readText(await plain.driver().get('tb/a.txt'))).toBe('of tb');
  });

  it('lists, copies and deletes only in the tenant, also when one tenant id starts with another', async () => {
    const { plain, view } = setup();
    await plain.driver().put('ta2/x/1.txt', 'other');
    const files = view.driver();
    await files.put('x/1.txt', 'v');
    await files.copy('x/1.txt', 'y/2.txt');
    expect(await keys(files.list(''))).toEqual(['x/1.txt', 'y/2.txt']);
    expect(await files.deletePrefix('x')).toBe(1);
    expect(await keys(plain.driver().list(''))).toEqual(['ta/y/2.txt', 'ta2/x/1.txt']);
  });

  it('gives template keys that its driver takes, and the full key of the plain manager', () => {
    const { plain, view } = setup();
    const key = view.key('media.poster', { module: 'media', id: 42 }, { generation: 3 });
    expect(key).toBe('media/42/poster.g3.jpg');
    expect(view.fullKey(key)).toBe(plain.key('media.poster', { tenant: 'ta', module: 'media', id: 42 }, { generation: 3 }));
  });

  it('presigns the object of the tenant', async () => {
    const { view } = setup();
    const signed = await view.presign('media.upload', { id: 7 }, { method: 'GET' });
    expect(signed.key).toBe('7/source.mp4');
    expect(signed.url).toContain('ta/7/source.mp4');
    expect(await view.driver().presign('7/source.mp4', { method: 'GET', expiresIn: 60 })).toContain('ta/7/source.mp4');
  });

  it('refuses a template of no tenant, a key that leaves the tenant and a tenant that is not one segment', async () => {
    const { view, current } = setup();
    expect(() => view.key('site.logo', { id: 1 })).toThrow(expect.objectContaining({ code: 'storage.tenant.template' }));
    await expect(view.driver().get('../tb/a.txt')).rejects.toMatchObject({ code: 'storage.key.invalid' });
    for (const tenant of ['', 'ta/tb', '..']) {
      current.tenant = tenant;
      await expect(view.driver().get('a.txt')).rejects.toMatchObject({ code: 'storage.key.invalid_value' });
    }
  });

  it('throws the error of the tenant function on every operation', async () => {
    const { plain, view, current } = setup();
    current.tenant = undefined;
    const d = view.driver();
    const missing = { code: 'db.tenant.missing' };
    const operations = [
      () => d.put('k', 'v'),
      () => d.get('k'),
      () => d.head('k'),
      () => d.delete('k'),
      () => d.deletePrefix('k'),
      () => d.copy('k', 'l'),
      () => d.presign('k', { method: 'GET', expiresIn: 60 }),
      () => view.presign('media.upload', { id: 1 }, { method: 'GET' }),
    ];
    for (const run of operations) await expect(run()).rejects.toMatchObject(missing);
    for (const run of [() => d.list(''), () => view.key('media.upload', { id: 1 }), () => view.fullKey('k')]) expect(run).toThrow(expect.objectContaining(missing));
    expect(await keys(plain.driver().list(''))).toEqual([]);
  });
});

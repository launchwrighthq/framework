import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BootError, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { FakeStorageDriver, LocalStorageDriver, readText, STORAGE, storageProvider } from '../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });
const SECRET = 'local-signing-key-for-tests-only-0123456789';
const TEMPLATES = {
  'media.poster': { template: '{tenant}/{module}/{id}/poster.jpg', generation: true, visibility: 'public' },
  'media.upload': {
    template: '{tenant}/{module}/{id}/source.mp4',
    visibility: 'private',
    presign: { put: { maxTtlSeconds: 900, maxBytes: 1000, contentTypes: ['video/mp4'] } },
  },
};

async function boot(storage: Record<string, unknown>, env = 'local') {
  const app = createApp({ providers: [storageProvider], config: { storage }, env, logger: silent });
  await app.boot();
  return app;
}

async function bootError(storage: Record<string, unknown>): Promise<BootError> {
  const err = await boot(storage).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('storageProvider', () => {
  it('binds STORAGE with the local driver by default', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-storage-'));
    const app = await boot({ drivers: { local: { root } } });
    const d = app.get(STORAGE).driver();
    expect(d).toBeInstanceOf(LocalStorageDriver);
    await d.put('t1/a.txt', 'hello');
    expect(await readText(await app.get(STORAGE).driver('local').get('t1/a.txt'))).toBe('hello');
  });

  it('fails boot with BootError that names a missing s3 key', async () => {
    const err = await bootError({ default: 's3', drivers: { s3: { region: 'auto' } } });
    expect(err.context).toMatchObject({ module: 'storage', key: 'storage.drivers.s3.bucket', envFile: '.env.local' });
    expect(err.message).toContain('storage.drivers.s3.bucket');
  });

  it('fails boot for static s3 credentials with empty keys', async () => {
    const err = await bootError({ default: 's3', drivers: { s3: { bucket: 'media', credentials: 'static', accessKeyId: '', secretAccessKey: '' } } });
    expect(err.context.key).toBe('storage.drivers.s3.accessKeyId');
    expect(err.cause).toMatchObject({ code: 'storage.s3.credentials' });
  });

  it('fails boot for a missing bunny access key and a local baseUrl without a signing key', async () => {
    const bunny = await bootError({ default: 'bunny', drivers: { bunny: { zone: 'z' } } });
    expect(bunny.context.key).toBe('storage.drivers.bunny.accessKey');
    const local = await bootError({ drivers: { local: { baseUrl: 'http://localhost:3000/_storage' } } });
    expect(local.context.key).toBe('storage.drivers.local.signingKey');
  });

  it('fails boot for an unknown driver and for a bad template', async () => {
    expect((await bootError({ default: 'ftp' })).context.key).toBe('storage.default');
    const bad = await bootError({ default: 'fake', templates: { 'media.x': { template: 'shared/{id}', visibility: 'private' } } });
    expect(bad.context.key).toBe('storage.templates.media.x.template');
  });
});

describe('StorageManager templates', () => {
  async function manager() {
    const app = await boot({
      default: 'local',
      drivers: { local: { root: mkdtempSync(join(tmpdir(), 'lw-storage-')), baseUrl: 'http://localhost:3000/_storage', signingKey: SECRET }, fake: {} },
      templates: TEMPLATES,
    });
    return app.get(STORAGE);
  }

  it('makes keys from named templates', async () => {
    const m = await manager();
    expect(m.key('media.poster', { tenant: 't1', module: 'media', id: 42 }, { generation: 2 })).toBe('t1/media/42/poster.g2.jpg');
    expect(() => m.key('media.none', {})).toThrow(expect.objectContaining({ code: 'storage.template.unknown' }));
  });

  it('presigns inside the rules and refuses outside them', async () => {
    const m = await manager();
    const vars = { tenant: 't1', module: 'media', id: 7 };
    const ok = await m.presign('media.upload', vars, { method: 'PUT', contentType: 'video/mp4', contentLength: 500 });
    expect(ok).toMatchObject({ key: 't1/media/7/source.mp4', method: 'PUT', expiresIn: 900, headers: { 'content-type': 'video/mp4' } });
    const local = m.driver('local') as LocalStorageDriver;
    expect(local.verify(ok.url, ok.key, { method: 'PUT' })?.contentType).toBe('video/mp4');
    await expect(m.presign('media.upload', vars, { method: 'PUT', contentType: 'text/html', contentLength: 5 })).rejects.toMatchObject({
      code: 'storage.presign.refused',
    });
    await expect(m.presign('media.upload', vars, { method: 'PUT', contentType: 'video/mp4', contentLength: 5, expiresIn: 901 })).rejects.toMatchObject({
      code: 'storage.presign.refused',
    });
  });

  it('presigns with a named driver', async () => {
    const m = await manager();
    const r = await m.presign('media.poster', { tenant: 't1', module: 'media', id: 1 }, { method: 'GET', generation: 1, driver: 'fake' });
    expect(m.driver('fake')).toBeInstanceOf(FakeStorageDriver);
    expect(r.url).toContain('https://fake-storage.invalid/t1/media/1/poster.g1.jpg');
    expect(r.expiresIn).toBe(3600);
  });

  it('refuses presign on a driver without the capability', async () => {
    const app = await boot({ default: 'local', drivers: { local: { root: mkdtempSync(join(tmpdir(), 'lw-storage-')) } }, templates: TEMPLATES });
    await expect(
      app.get(STORAGE).presign('media.poster', { tenant: 't1', module: 'media', id: 1 }, { method: 'GET', generation: 1 }),
    ).rejects.toMatchObject({ code: 'storage.capability.missing' });
  });
});

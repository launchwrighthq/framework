import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { DeferredS3StorageDriver, FakeStorageDriver, readText, STORAGE, storageProvider } from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });

async function boot(storage: Record<string, unknown>) {
  const app = createApp({ providers: [storageProvider], config: { storage }, env: 'local', logger: silent });
  await app.boot();
  return app;
}

describe('StorageManager', () => {
  it('boots two fake stores under two names and keeps their objects apart', async () => {
    const app = await boot({ default: 'media', drivers: { media: { driver: 'fake' }, backups: { driver: 'fake' } } });
    const media = app.get(STORAGE).driver('media');
    const backups = app.get(STORAGE).driver('backups');
    expect(media).toBeInstanceOf(FakeStorageDriver);
    expect(backups).toBeInstanceOf(FakeStorageDriver);
    await media.put('t1/a.txt', 'poster');
    expect(await readText(await media.get('t1/a.txt'))).toBe('poster');
    expect(await backups.head('t1/a.txt')).toBeNull();
  });

  it('boots two s3 stores of two buckets under two names', async () => {
    const s3 = { region: 'eu-central-1', accessKeyId: 'test', secretAccessKey: 'test-secret' };
    const app = await boot({ default: 'media', drivers: { media: { driver: 's3', bucket: 'media', ...s3 }, archive: { driver: 's3', bucket: 'archive', ...s3 } } });
    const buckets = ['media', 'archive'].map((name) => {
      const d = app.get(STORAGE).driver(name);
      expect(d).toBeInstanceOf(DeferredS3StorageDriver);
      return (d as DeferredS3StorageDriver).config.bucket;
    });
    expect(buckets).toEqual(['media', 'archive']);
  });
});

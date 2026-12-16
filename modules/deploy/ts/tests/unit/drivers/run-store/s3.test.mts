import { BunnyStorageDriver } from '@launchwrighthq/storage';
import { FakeStorageDriver } from '@launchwrighthq/storage/testing';
import { describe, expect, it } from 'vitest';
import { type LockHolder, type RunRecord, S3RunStore, s3RunStoreConfig } from '../../../../src/index.mts';

const RECORD: RunRecord = { run: 'r-20261215-1012-a1b2', environment: 'production', commit: 'a'.repeat(40), host: 'laptop', result: 'running', apply: true, startedAt: '2026-12-15T10:12:00.000Z', steps: [], releases: {} };
const HOLDER: LockHolder = { run: RECORD.run, host: RECORD.host, commit: RECORD.commit, startedAt: RECORD.startedAt };

describe('S3RunStore', () => {
  it('keeps the lock, the live record, the step logs and the final record under the prefix', async () => {
    const storage = new FakeStorageDriver();
    const store = new S3RunStore({ prefix: 'acme/runs' }, { storage });
    await store.lock.acquire('production', HOLDER);
    await store.write('production', RECORD);
    await store.writeLog('production', RECORD.run, 'images', 'build web\n');
    await store.log.append('production', { ...RECORD, result: 'ok' });
    const run = `acme/runs/production/runs/${RECORD.run}`;
    expect([...storage.objects.keys()].sort()).toEqual(['acme/runs/production/lock.json', `acme/runs/production/log/${RECORD.run}.json`, `${run}/logs/images.log`, `${run}/run.json`]);
    expect(JSON.parse(storage.objects.get(`${run}/run.json`)?.bytes.toString('utf8') ?? '')).toEqual({ ...RECORD, result: 'ok' });
  });

  it('writes the lock only when no lock object exists', async () => {
    const storage = new FakeStorageDriver();
    await storage.put('deploy-runs/production/lock.json', JSON.stringify(HOLDER));
    const store = new S3RunStore({}, { storage });
    await expect(store.lock.acquire('production', { ...HOLDER, run: 'r-20261215-1100-ffff' })).rejects.toMatchObject({ code: 'deploy.run.locked', context: HOLDER });
  });

  it('refuses at construction a storage driver without conditionalPut', () => {
    const storage = new BunnyStorageDriver({ zone: 'runs', accessKey: 'zone-password' });
    expect(() => new S3RunStore({}, { storage })).toThrow(expect.objectContaining({ code: 'deploy.run.store', context: { store: 's3', storage: 'bunny' } }));
  });

  it('needs no run key, because the config section holds the bucket and its credentials', () => {
    expect(new S3RunStore({ bucket: 'runs', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-for-tests' }).requires()).toEqual([]);
  });

  it.each([
    [{ region: 'eu-central-1' }, 'bucket'],
    [{ bucket: '' }, 'bucket'],
    [{ bucket: 'runs', credentials: 'static', secretAccessKey: 'secret-for-tests' }, 'accessKeyId'],
    [{ bucket: 'runs', accessKeyId: 'AKIDEXAMPLE' }, 'secretAccessKey'],
  ])('refuses at construction the config %j and names the missing key', (cfg, key) => {
    expect(() => new S3RunStore(cfg)).toThrow(
      expect.objectContaining({ code: 'deploy.run.store', message: `run store s3: deploy.runStore.drivers.s3.${key} is not set. Set it in the deploy config section before the run.`, context: { store: 's3', key: `deploy.runStore.drivers.s3.${key}` } }),
    );
  });

  it('builds with a bucket and no keys, for the AWS credential chain', () => {
    expect(new S3RunStore({ bucket: 'runs' }).name).toBe('s3');
  });

  it('refuses the lock with deploy.run.store when the storage s3 driver refuses its keys', async () => {
    const store = new S3RunStore({ bucket: 'runs', endpoint: 'not a url' });
    await expect(store.lock.acquire('production', HOLDER)).rejects.toMatchObject({ code: 'deploy.run.store', context: { store: 's3' } });
  });

  it('refuses an unknown key of the config', () => {
    expect(s3RunStoreConfig.safeParse({ bucket: 'runs', bucketName: 'runs' }).success).toBe(false);
  });
});

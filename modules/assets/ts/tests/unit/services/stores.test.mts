import { join } from 'node:path';
import { DeferredS3StorageDriver, LocalStorageDriver } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { storeOpener } from '../../../src/services/stores.mts';

describe('storeOpener', () => {
  it('gives an s3 store the deferred driver with static credentials and no prefix option', async () => {
    const driver = await storeOpener('/repo')('exp', { driver: 's3', bucket: 'team-exp', region: 'auto', prefix: 'runs' }, { accessKeyId: 'id-1', secretAccessKey: 'key-1' });
    expect(driver).toBeInstanceOf(DeferredS3StorageDriver);
    expect((driver as DeferredS3StorageDriver).config).toMatchObject({ bucket: 'team-exp', region: 'auto', credentials: 'static', accessKeyId: 'id-1' });
  });

  it('resolves the root of a local store against the checkout', async () => {
    const driver = await storeOpener('/repo')('nas', { driver: 'local', root: 'shared/assets' }, {});
    expect((driver as LocalStorageDriver).config.root).toBe(join('/repo', 'shared/assets'));
  });
});

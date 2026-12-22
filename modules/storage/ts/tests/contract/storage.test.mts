import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { S3StorageDriver } from '../../src/drivers/storage/s3.mts';
import { BunnyStorageDriver, LocalStorageDriver, storageConfig, StorageManager, tenantStorage } from '../../src/index.mts';
import { FakeStorageDriver, storageConditionalPutContract, storageContract } from '../../src/testing/index.mts';
import { emulateBunny, emulateS3 } from '../support/emulators.mts';

const CREDENTIALS = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };

runContract(storageContract, () => new FakeStorageDriver());

// The driver of the tenant view keeps the contract of the driver behind it.
runContract(storageContract, () => {
  const manager = new StorageManager(storageConfig.parse({ default: 'fake', drivers: { fake: {} } }), createContainer());
  return tenantStorage(manager, () => 'tenant-1').driver();
});

runContract(
  storageContract,
  () =>
    new LocalStorageDriver({
      root: mkdtempSync(join(tmpdir(), 'lw-storage-')),
      baseUrl: 'http://localhost:3000/_storage',
      signingKey: 'local-signing-key-for-tests-only-0123456789',
    }),
);

// Without baseUrl and signingKey the local driver has no presign capability.
runContract(storageContract, () => new LocalStorageDriver({ root: mkdtempSync(join(tmpdir(), 'lw-storage-')) }));

runContract(storageContract, () => {
  emulateS3(2);
  return new S3StorageDriver({ bucket: 'media', region: 'auto', endpoint: 'https://acc.r2.cloudflarestorage.com', forcePathStyle: true, ...CREDENTIALS });
});

runContract(storageContract, () => {
  const bunny = emulateBunny({ zone: 'lw-test', accessKey: 'zone-password' });
  return new BunnyStorageDriver({ zone: 'lw-test', accessKey: 'zone-password' }, { fetch: bunny.fetch });
});

const S3 = { bucket: 'runs', region: 'eu-central-1', ...CREDENTIALS };

runContract(storageConditionalPutContract, () => new FakeStorageDriver());

runContract(storageConditionalPutContract, () => new LocalStorageDriver({ root: mkdtempSync(join(tmpdir(), 'lw-storage-')) }));

runContract(storageConditionalPutContract, () => {
  emulateS3();
  return new S3StorageDriver(S3);
});

runContract(storageConditionalPutContract, () => {
  const bunny = emulateBunny({ zone: 'lw-test', accessKey: 'zone-password' });
  return new BunnyStorageDriver({ zone: 'lw-test', accessKey: 'zone-password' }, { fetch: bunny.fetch });
});

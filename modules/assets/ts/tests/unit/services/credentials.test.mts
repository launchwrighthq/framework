import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { storeCredentials } from '../../../src/services/credentials.mts';

const S3 = { exp: { driver: 's3' as const, bucket: 'team-exp' } };
const SECRET = 'not-a-real-secret-0123456789';

describe('storeCredentials', () => {
  it('maps the env keys of an s3 store to the driver options', async () => {
    const values = { ASSETS_EXP_ACCESS_KEY_ID: 'id-1', ASSETS_EXP_SECRET_ACCESS_KEY: SECRET };
    const got = await storeCredentials(S3, { values, envFile: '.env.local', root: '/repo', main: '/repo' });
    expect(got).toEqual({ exp: { accessKeyId: 'id-1', secretAccessKey: SECRET } });
  });

  it('names the missing key, the env file and lw env pull, and no value', async () => {
    const values = { ASSETS_EXP_SECRET_ACCESS_KEY: SECRET };
    const failure = storeCredentials(S3, { values, envFile: '.env.ci', root: '/repo', main: '/repo' });
    await expect(failure).rejects.toMatchObject({
      code: 'assets.credentials.missing',
      message: '.env.ci set no value for ASSETS_EXP_ACCESS_KEY_ID; run lw env pull to fill .env.ci from the secret store, or set the keys there',
    });
  });

  it('takes an empty key of a worktree from the env file of the main checkout', async () => {
    const main = await tmpDir();
    await writeFile(join(main, '.env.local'), `OTHER_KEY=main-only\nASSETS_EXP_ACCESS_KEY_ID=id-main\nASSETS_EXP_SECRET_ACCESS_KEY=${SECRET}\n`);
    const values = { ASSETS_EXP_ACCESS_KEY_ID: 'id-worktree', ASSETS_EXP_SECRET_ACCESS_KEY: '' };
    const got = await storeCredentials(S3, { values, envFile: '.env.local', root: await tmpDir(), main });
    expect(got).toEqual({ exp: { accessKeyId: 'id-worktree', secretAccessKey: SECRET } });
  });

  it('needs no key for a local or a fake store', async () => {
    const stores = { nas: { driver: 'local' as const, root: '/mnt' }, mem: { driver: 'fake' as const } };
    expect(await storeCredentials(stores, { values: {}, envFile: '.env.local', root: '/repo', main: '/repo' })).toEqual({ nas: {}, mem: {} });
  });
});

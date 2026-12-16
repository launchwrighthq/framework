// The run store contract on the drivers that need no git: fake, local and s3. The git driver runs it in tests/integration/drivers/run-store/.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe } from 'vitest';
import { FakeStorageDriver } from '@launchwrighthq/storage/testing';
import { LocalStorageDriver } from '@launchwrighthq/storage';
import { FakeRunStore, type GitRunner, LocalRunStore, S3RunStore } from '../../src/index.mts';
import { runRunStoreContract } from '../../src/testing/index.mts';

// The local store finds its folder through git only when `dir` is empty; these stores set `dir`.
const noGit: GitRunner = {
  async git(args) {
    return { code: 2, stdout: '', stderr: `no git in this test: ${args.join(' ')}` };
  },
};

describe('fake run store', () => {
  runRunStoreContract(() => new FakeRunStore(), { unreachable: () => new FakeRunStore({ unreachable: 'the fake store is out of reach' }) });
});

describe('local run store', () => {
  runRunStoreContract(async () => new LocalRunStore({ dir: await tmpDir() }, { git: noGit, root: '/srv/project' }), {
    unreachable: async () => {
      const file = join(await tmpDir(), 'file');
      await writeFile(file, 'not a folder');
      return new LocalRunStore({ dir: join(file, 'runs') }, { git: noGit, root: '/srv/project' });
    },
  });
});

describe('s3 run store', () => {
  runRunStoreContract(() => new S3RunStore({}, { storage: new FakeStorageDriver() }), {
    unreachable: async () => {
      const file = join(await tmpDir(), 'file');
      await writeFile(file, 'not a folder');
      return new S3RunStore({}, { storage: new LocalStorageDriver({ root: join(file, 'bucket') }) });
    },
  });
});

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { checkoutCommit, LaunchwrightError, projectRoot, projectStamp, readVersionFile } from '../../../src/index.mts';

const SHA_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA_B = 'b2c3d4e5f60718293a4b5c6d7e8f9012345678a1';
const NOW = new Date('2026-11-20T10:31:07Z');

async function put(dir: string, file: string, text: string): Promise<void> {
  await mkdir(join(dir, file, '..'), { recursive: true });
  await writeFile(join(dir, file), text);
}

function failure(fn: () => unknown): LaunchwrightError {
  try {
    fn();
  } catch (e) {
    if (e instanceof LaunchwrightError) return e;
    throw e;
  }
  throw new Error('expected a LaunchwrightError');
}

describe('readVersionFile', () => {
  it('reads the version of the VERSION file at the root', async () => {
    const root = await tmpDir();
    await put(root, 'VERSION', '1.4.0\n');
    expect(readVersionFile(root)).toBe('1.4.0');
  });

  it('refuses a missing file and a file of two lines with code release.version.file', async () => {
    const root = await tmpDir();
    expect(failure(() => readVersionFile(root))).toMatchObject({ code: 'release.version.file', context: { problem: 'missing' } });
    await put(root, 'VERSION', '1.4.0\n1.5.0\n');
    expect(failure(() => readVersionFile(root))).toMatchObject({ code: 'release.version.file', context: { problem: 'lines' } });
  });
});

describe('checkoutCommit', () => {
  it('reads a loose branch ref from a folder below the checkout', async () => {
    const root = await tmpDir();
    await put(root, '.git/HEAD', 'ref: refs/heads/main\n');
    await put(root, '.git/refs/heads/main', `${SHA_A}\n`);
    await mkdir(join(root, 'apps/api'), { recursive: true });
    expect(checkoutCommit(join(root, 'apps/api'))).toBe(SHA_A);
  });

  it('reads a packed ref and a detached HEAD', async () => {
    const root = await tmpDir();
    await put(root, '.git/HEAD', 'ref: refs/heads/main\n');
    await put(root, '.git/packed-refs', `# pack-refs with: peeled fully-peeled sorted\n${SHA_B} refs/heads/feat\n${SHA_A} refs/heads/main\n`);
    expect(checkoutCommit(root)).toBe(SHA_A);
    await put(root, '.git/HEAD', `${SHA_B}\n`);
    expect(checkoutCommit(root)).toBe(SHA_B);
  });

  it('follows the gitdir file of a worktree to the common refs', async () => {
    const main = await tmpDir();
    const tree = await tmpDir();
    await put(main, '.git/refs/heads/feat', `${SHA_B}\n`);
    await put(main, '.git/worktrees/feat/HEAD', 'ref: refs/heads/feat\n');
    await put(main, '.git/worktrees/feat/commondir', '../..\n');
    await put(tree, '.git', `gitdir: ${join(main, '.git/worktrees/feat')}\n`);
    expect(checkoutCommit(tree)).toBe(SHA_B);
  });

  it('gives null with no git folder and for a branch with no commit', async () => {
    const root = await tmpDir();
    expect(checkoutCommit(root)).toBeNull();
    await put(root, '.git/HEAD', 'ref: refs/heads/main\n');
    expect(checkoutCommit(root)).toBeNull();
  });
});

describe('projectRoot', () => {
  it('finds the nearest folder with launchwright.config.ts, else keeps the start', async () => {
    const root = await tmpDir();
    await put(root, 'launchwright.config.ts', 'export default {};\n');
    await mkdir(join(root, 'apps/api/src'), { recursive: true });
    expect(projectRoot(join(root, 'apps/api/src'))).toBe(root);
    const bare = await tmpDir();
    expect(projectRoot(bare)).toBe(bare);
  });
});

describe('projectStamp', () => {
  const vars = { LW_VERSION: '1.4.0', LW_RELEASE: '1842-a1b2c3d', LW_COMMIT: SHA_A, LW_BUILT_AT: '2026-11-20T10:31:07Z' };

  it('takes every field from the four build variables', async () => {
    const root = await tmpDir();
    await put(root, 'VERSION', '9.9.9\n');
    expect(projectStamp({ root, vars, now: NOW })).toEqual({ version: '1.4.0', release: '1842-a1b2c3d', commit: SHA_A, builtAt: '2026-11-20T10:31:07Z' });
  });

  it('falls back to VERSION, release dev, the checkout commit and the load time', async () => {
    const root = await tmpDir();
    await put(root, 'VERSION', '0.3.0\n');
    await put(root, '.git/HEAD', `${SHA_B}\n`);
    expect(projectStamp({ root, vars: { LW_VERSION: '' }, now: NOW })).toEqual({ version: '0.3.0', release: 'dev', commit: SHA_B, builtAt: NOW.toISOString() });
  });

  it('gives version 0.0.0 and commit null with no VERSION file and no git', async () => {
    const root = await tmpDir();
    expect(projectStamp({ root, vars: {}, now: NOW })).toEqual({ version: '0.0.0', release: 'dev', commit: null, builtAt: NOW.toISOString() });
  });

  it('takes one variable alone and fills the other fields from the checkout', async () => {
    const root = await tmpDir();
    expect(projectStamp({ root, vars: { LW_RELEASE: '7-abcdef0' }, now: NOW })).toMatchObject({ version: '0.0.0', release: '7-abcdef0', commit: null });
  });

  it('refuses a bad variable with kernel.stamp.invalid that names it', async () => {
    const root = await tmpDir();
    const err = failure(() => projectStamp({ root, vars: { ...vars, LW_RELEASE: 'latest' }, now: NOW }));
    expect(err).toMatchObject({ code: 'kernel.stamp.invalid', context: { field: 'release', variable: 'LW_RELEASE' } });
    expect(err.message).toMatch(/^LW_RELEASE /);
  });

  it('refuses a bad VERSION file in the fallback', async () => {
    const root = await tmpDir();
    await put(root, 'VERSION', 'one\n');
    expect(failure(() => projectStamp({ root, vars: {}, now: NOW }))).toMatchObject({ code: 'release.version.file', context: { problem: 'semver' } });
  });
});

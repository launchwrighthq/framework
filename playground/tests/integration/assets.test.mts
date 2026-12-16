// `lw assets` on the two sets of the playground config: `lab-runs` (a mirror of lab/*/runs) and
// `seed` (data/seed, locked in assets.lock), both on the local store `team` in .lw/assets-store.
// Each test works on a scratch git repository with the config, assets.lock and an experiment of
// the playground, so the store, the sync state and the blob cache stay in that repository.
import { cp, lstat, readFile, readlink, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { childEnv, copyLab, writeLabFiles } from '../support/lab.mts';
import { lw, PLAYGROUND } from '../support/playground.mts';

const RUNS = 'lab/notes-ranking/runs';
const RUN_FILES = { [`${RUNS}/r1/run.json`]: '{"id":"r1"}\n', [`${RUNS}/r1/out/top.csv`]: 'note,opens\nShopping list,73\n' };
const SEED = ['data/seed/notes/opens.csv', 'data/seed/readme.txt'];

let root: string;

function assets(args: string[]): { status: number; out: string } {
  const got = lw(['assets', ...args], root, childEnv() as Record<string, string>);
  return { status: got.status, out: got.stdout + got.stderr };
}

async function projectFiles(): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const name of ['launchwright.config.ts', 'env.toml', 'assets.lock', '.gitignore']) files[name] = await readFile(join(PLAYGROUND, name), 'utf8');
  return files;
}

beforeEach(async () => {
  root = await copyLab(await tmpDir(), ['notes-ranking'], await projectFiles());
  await writeLabFiles(root, RUN_FILES);
  await symlink('r1', join(root, RUNS, 'latest'));
  await cp(join(PLAYGROUND, 'fixtures', 'assets', 'seed'), join(root, 'data', 'seed'), { recursive: true });
});

describe('lw assets on the playground sets', () => {
  it('lists the new run files and checks the seed files against assets.lock', () => {
    const got = assets(['status']);
    expect(got.status, got.out).toBe(0);
    expect(got.out).toContain(`new local ${RUNS}/r1/run.json`);
    expect(got.out).toContain(`new local ${RUNS}/r1/out/top.csv`);
    expect(got.out).toContain('seed (locked, store team): 2 of 2 files match assets.lock');
  });

  it('moves nothing without --apply and ends with the count to move', async () => {
    const got = assets(['push']);
    expect(got.status, got.out).toBe(0);
    expect(got.out.trim().split('\n').at(-1)).toMatch(/^dry run: 5 files to move \(\d+ B\); add --apply to move them$/);
    await expect(lstat(join(root, '.lw', 'assets-store'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('pushes both sets to the local store and pulls them back into an empty checkout', async () => {
    const push = assets(['push', '--apply']);
    expect(push.status, push.out).toBe(0);
    for (const path of [...Object.keys(RUN_FILES), `${RUNS}/latest`, ...SEED]) await rm(join(root, path), { recursive: true });
    const pull = assets(['pull', '--apply']);
    expect(pull.status, pull.out).toBe(0);
    // A push fills no blob cache, so the pull of the locked set reads each blob from the store.
    expect(pull.out).toContain(`seed (locked, store team): ${SEED.length} files written`);
    expect(pull.out).toContain(`${SEED.length} downloaded, the rest from the cache`);
    for (const [path, text] of Object.entries(RUN_FILES)) expect(await readFile(join(root, path), 'utf8')).toBe(text);
    expect(await readlink(join(root, RUNS, 'latest'))).toBe('r1');
    for (const path of SEED) expect(await readFile(join(root, path))).toEqual(await readFile(join(PLAYGROUND, 'fixtures', 'assets', 'seed', path.slice('data/seed/'.length))));
    const verify = assets(['verify']);
    expect(verify.status, verify.out).toBe(0);
  });
});

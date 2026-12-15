// Test helpers: a checkout folder with files, a git repository, and one run of `lw assets`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { StorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { type AssetsCommandOptions, assetsCommand } from '../../src/index.mts';

export interface AssetsRunResult {
  code: number;
  out: string[];
  err: string[];
}

export function writeTree(root: string, files: Record<string, string | Buffer>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  }
}

/** A new checkout folder that holds `files`. */
export async function makeCheckout(files: Record<string, string | Buffer> = {}): Promise<string> {
  const root = await tmpDir();
  writeTree(root, files);
  return root;
}

/** Runs git in `root` and gives its trimmed output. */
export function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

/** Makes `root` a git repository on branch main with one commit of `files`. */
export function gitRepo(root: string, files: Record<string, string> = { 'README.md': 'demo\n' }): void {
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  for (const [key, value] of [['user.name', 'test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']] as const) git(root, 'config', key, value);
  writeTree(root, files);
  git(root, 'add', ...Object.keys(files));
  git(root, 'commit', '-q', '-m', 'chore: start');
}

/** One store of each test: the fake store `mem` and the sets that use it. */
export function memSection(sets: Record<string, { paths: string[]; mode: 'mirror' | 'locked' }>): Record<string, unknown> {
  return { stores: { mem: { driver: 'fake', prefix: 'team' } }, sets: Object.fromEntries(Object.entries(sets).map(([n, s]) => [n, { ...s, store: 'mem' }])) };
}

/**
 * Runs `lw assets <args>` in `root` with section `section`. Every store opens as `store`. Outside
 * git unless `extra.checkout` says otherwise.
 */
export async function runAssets(root: string, args: string[], section: Record<string, unknown>, store: StorageDriver, extra: Partial<AssetsCommandOptions> = {}): Promise<AssetsRunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await assetsCommand.run(args, {
    cwd: root,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    config: { assets: section },
    envValues: {},
    envFile: '.env.local',
    openStore: () => store,
    checkout: { root, main: root, git: false },
    ...extra,
  });
  return { code, out, err };
}

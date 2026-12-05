import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileResult } from '../../src/services/record.mts';
import { tmpDir } from '../../src/services/tmp-dir.mts';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const PRESET = fileURLToPath(new URL('../../src/vitest/index.mts', import.meta.url));

export interface SandboxRun {
  root: string;
  code: number | null;
  /** The terminal output of the nested run, without colours. */
  output: string;
  /** The file results of the run record, by path from the module folder (`ts/tests/...`). */
  files: Map<string, FileResult>;
}

/**
 * Links the packages of the testing package and the testing package itself into `target`. The
 * root node_modules holds no hoisted package, so a sandbox file resolves its imports here.
 */
async function linkPackages(target: string): Promise<void> {
  const own = fileURLToPath(new URL('../../node_modules', import.meta.url));
  await mkdir(join(target, '@launchwrighthq'), { recursive: true });
  for (const name of await readdir(own)) {
    if (name !== '@launchwrighthq') await symlink(join(own, name), join(target, name));
  }
  for (const name of await readdir(join(own, '@launchwrighthq'))) {
    await symlink(join(own, '@launchwrighthq', name), join(target, '@launchwrighthq', name));
  }
  await symlink(fileURLToPath(new URL('../..', import.meta.url)), join(target, '@launchwrighthq', 'testing'));
}

/**
 * Runs a nested Vitest with the lwVitest preset on a one-module workspace in a temp folder.
 * `files` maps paths under the module folder (`mod/`) to their text. `rootFiles` maps paths under
 * the workspace root to their text, such as a package without `module.toml` and the
 * `pnpm-workspace.yaml` that names it. The run writes its record files to `<root>/record`.
 */
export async function runSandbox(files: Record<string, string>, env: Record<string, string> = {}, rootFiles: Record<string, string> = {}): Promise<SandboxRun> {
  const root = await tmpDir();
  const all: Record<string, string> = {
    'pnpm-workspace.yaml': 'packages:\n  - mod/ts\n',
    'vitest.config.mts': `import { lwVitest } from ${JSON.stringify(PRESET)};\nexport default lwVitest();\n`,
    'mod/module.toml': 'name = "sandbox"\n',
    'mod/ts/package.json': '{ "name": "@sandbox/mod", "type": "module" }\n',
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`mod/${path}`, text])),
    ...rootFiles,
  };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  await linkPackages(join(root, 'node_modules'));
  const childEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITEST')) childEnv[key] = value;
  }
  const record = join(root, 'record');
  const args = [join(REPO, 'node_modules/vitest/vitest.mjs'), 'run'];
  const { code, output } = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...childEnv, LW_TEST_WORKERS: '2', NO_COLOR: '1', ...env, LW_TEST_RECORD_DIR: record },
    });
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      text += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (exit) => resolve({ code: exit, output: text }));
  });
  const recordFile = join(record, 'vitest-files.json');
  if (!existsSync(recordFile)) throw new Error(`the nested vitest wrote no record (exit ${code}):\n${output}`);
  const results = JSON.parse(await readFile(recordFile, 'utf8')) as FileResult[];
  return { root, code, output, files: new Map(results.map((r) => [r.path.replace(/^mod\//, ''), r])) };
}

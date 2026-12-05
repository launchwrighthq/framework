import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Spawner } from '../../src/commands/python.mts';
import { temp } from './cli.mts';

async function put(file: string, text: string): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, text);
}

/** A framework checkout with modules `kernel` and `queue` (TS and Python), a built CLI and its install. */
export async function frameworkCheckout(): Promise<string> {
  const root = await temp('lw-framework-');
  for (const m of ['kernel', 'queue']) {
    await put(join(root, 'modules', m, 'module.toml'), `name = "${m}"\n`);
    await put(join(root, 'modules', m, 'ts', 'package.json'), `{"name":"@launchwrighthq/${m}"}\n`);
    await put(join(root, 'modules', m, 'py', 'pyproject.toml'), `[project]\nname = "launchwright-${m}"\nversion = "0.1.0"\n`);
  }
  await put(join(root, 'cli', 'package.json'), '{"name":"@launchwrighthq/cli"}\n');
  await put(join(root, 'cli', 'dist', 'main.mjs'), '\n');
  await mkdir(join(root, 'node_modules'));
  return root;
}

export const PROJECT_PYPROJECT = `[project]
name = "p"
version = "0.1.0"
dependencies = [
  "launchwright-queue~=0.1.0",
  "launchwright-kernel~=0.1.0",
]

# The framework packages.
[tool.uv.sources]
launchwright-queue = { git = "https://github.com/launchwrighthq/framework", tag = "v0.1.0", subdirectory = "modules/queue/py" }
local-tool = { path = "tools/local" }

[tool.ruff]
line-length = 100
`;

const DEPS = ['cli', 'kernel', 'queue', 'theme-x'];

/** A project with the npm packages of `DEPS` installed as folders, and `PROJECT_PYPROJECT`. */
export async function linkProject(): Promise<string> {
  const root = await temp('lw-linkproject-');
  await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
  await writeFile(join(root, 'package.json'), `${JSON.stringify({ name: 'p', dependencies: Object.fromEntries(DEPS.map((d) => [`@launchwrighthq/${d}`, '~0.1.0'])) })}\n`);
  await writeFile(join(root, 'pyproject.toml'), PROJECT_PYPROJECT);
  await installFolders(root);
  return root;
}

/** Writes a package folder for each package of `DEPS` that `node_modules` lacks, as `npm install` does. */
async function installFolders(root: string): Promise<void> {
  const scope = join(root, 'node_modules', '@launchwrighthq');
  await mkdir(scope, { recursive: true });
  const present = new Set(await readdir(scope));
  for (const d of DEPS.filter((name) => !present.has(name))) await put(join(scope, d, 'package.json'), `{"name":"@launchwrighthq/${d}"}\n`);
}

/** A spawner that records each call and installs the missing package folders on `npm install`. */
export function installSpawner(calls: string[][]): Spawner {
  return async (cmd, args, opts) => {
    calls.push([cmd, ...args]);
    if (cmd === 'npm') await installFolders(opts.cwd);
    return 0;
  };
}

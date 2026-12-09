#!/usr/bin/env node
// The gate step `consumer-types`: node tools/repo/consumer-types.mjs [package ...]
// A name without the scope, such as `auth` or `theme-default`, checks only that package.
//
// It packs each module and each theme as a release does. For each package, it makes one project
// from tools/fixtures/consumer-types/, installs the one tarball there with npm, and runs tsc on a
// file that imports the root export. npm installs the dependencies and the required peers, and no
// optional peer, so an import of an absent optional peer fails as it does in a project.
// The fixture sets the compiler flags and the range of @types/node. The packages come from a local
// registry of the pnpm store, so the step needs no network.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultVersion, moduleNames, npmPackTarballs, PackError, packAll, packTheme, ROOT, themeNames } from '../release/pack.mjs';
import { startRegistry } from '../release/registry.mjs';

const FIXTURE = join(ROOT, 'tools', 'fixtures', 'consumer-types');
const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const SCOPE = '@launchwrighthq/';
// The limit of one npm install or one tsc run of a project. A stuck tool gets SIGKILL.
const RUN_TIMEOUT_MS = 600_000;

/** Packs every module with a TS package and every theme into `out`. Returns `{ name, source, tarball }` per package. */
export function packPackages(out) {
  const version = defaultVersion();
  const modules = moduleNames().filter((m) => existsSync(join(ROOT, 'modules', m, 'ts', 'package.json')));
  const packed = packAll({ modules, version, out, wheels: false, dryRun: false }).npm;
  for (const theme of themeNames()) packed.push(packTheme(theme, { version, out, dryRun: false }));
  const tarballs = npmPackTarballs(packed.map((p) => p.dir), join(out, 'tarballs'));
  return packed.map((p, i) => ({ name: p.name, source: p.module.startsWith('themes/') ? p.module : `modules/${p.module}/ts`, tarball: tarballs[i] }));
}

/** Runs `cmd` and returns `{ code, output }`. It does not block the event loop, so the registry of this process answers. */
function runAsync(cmd, args, options) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], timeout: RUN_TIMEOUT_MS, killSignal: 'SIGKILL' });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', (cause) => fail(new PackError(`cannot run ${cmd}`, { cause })));
    child.on('close', (code, signal) => {
      if (signal !== null) fail(new PackError(`${cmd} ${args.join(' ')} ran longer than ${RUN_TIMEOUT_MS} ms and was stopped`));
      else done({ code, output });
    });
  });
}

/** The environment of an npm run that asks only the registry at `url`. */
function npmEnv(url, work) {
  const npmrc = join(work, 'npmrc');
  writeFileSync(npmrc, `registry=${url}\n`);
  const env = { ...process.env, npm_config_registry: url, npm_config_userconfig: npmrc };
  for (const key of Object.keys(env)) if (/^npm_config_@/i.test(key)) delete env[key];
  return env;
}

/** Makes the project of `pkg` in `dir` from the fixture, and installs the tarball of the package there. */
export async function installProject(pkg, dir, { env, cache }) {
  mkdirSync(dir, { recursive: true });
  cpSync(FIXTURE, dir, { recursive: true });
  writeFileSync(join(dir, 'consumer.mts'), `import * as root from '${pkg.name}';\nexport const roots = [root];\n`);
  const args = ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--no-update-notifier', '--cache', cache, pkg.tarball];
  const install = await runAsync('npm', args, { cwd: dir, env });
  if (install.code !== 0) throw new PackError(`npm install of ${pkg.name} failed with code ${install.code}\n${install.output.trim().split('\n').slice(-30).join('\n')}`);
}

/** Runs tsc on the project in `dir`. Returns the compiler output, which is empty when the project has no type error. */
export async function typeCheck(dir) {
  const result = await runAsync(process.execPath, [TSC, '-p', dir, '--pretty', 'false'], { cwd: dir, env: process.env });
  return result.code === 0 ? '' : result.output.trim() || `tsc ended with code ${result.code}`;
}

/** Runs `task` on each item, `limit` at a time. Returns the results in the order of `items`. */
async function inParallel(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) results[i] = await task(items[i]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** The packages that `names` pick: all of them for an empty list. An unknown name fails. */
function picked(packages, names) {
  if (names.length === 0) return packages;
  const unknown = names.filter((n) => !packages.some((p) => p.name === `${SCOPE}${n}`));
  if (unknown.length > 0) throw new PackError(`unknown packages: ${unknown.join(', ')}`);
  return packages.filter((p) => names.includes(p.name.slice(SCOPE.length)));
}

/** Checks each package in its own project. Returns `{ name, errors }` per package. */
async function checkPackages(packages, all, work) {
  const registry = await startRegistry({ tarballs: all.map((p) => p.tarball), cacheDir: join(work, 'registry') });
  try {
    const env = npmEnv(registry.url, work);
    const workers = Number(process.env.DEVBOX_WORKERS) || Math.min(4, availableParallelism());
    return await inParallel(packages, workers, async (pkg) => {
      const start = Date.now();
      const dir = join(work, 'projects', pkg.name.slice(SCOPE.length));
      await installProject(pkg, dir, { env, cache: join(work, 'cache') });
      const errors = await typeCheck(dir);
      const seconds = Math.round((Date.now() - start) / 1000);
      console.log(`consumer-types: ${pkg.name} ${errors === '' ? 'ok' : 'FAILED'} (${seconds} s)`);
      return { name: pkg.name, errors };
    });
  } finally {
    await registry.close();
  }
}

async function main(names) {
  const work = mkdtempSync(join(tmpdir(), 'lw-consumer-types-'));
  try {
    const all = packPackages(join(work, 'pack'));
    const results = await checkPackages(picked(all, names), all, work);
    const failed = results.filter((r) => r.errors !== '');
    for (const r of failed) console.error(`\n== ${r.name}\n${r.errors}`);
    console.log(`consumer-types: ${results.length - failed.length} of ${results.length} packages pass`);
    return failed.length === 0 ? 0 : 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof PackError)) throw error;
    console.error(`consumer-types: ${error.message}`);
    process.exitCode = 1;
  }
}

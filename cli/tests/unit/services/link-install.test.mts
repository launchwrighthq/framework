import { existsSync } from 'node:fs';
import { lstat, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { LINK_FILE } from '../../../src/services/link-mode.mts';
import { linkFramework, restorePins } from '../../../src/services/link-install.mts';
import { frameworkCheckout, installSpawner, linkProject, PROJECT_PYPROJECT } from '../../support/framework-checkout.mts';

function options(calls: string[][]) {
  const lines: string[] = [];
  return { lines, opts: { spawner: installSpawner(calls), env: {}, out: (line: string) => lines.push(line) } };
}

async function sources(root: string): Promise<Record<string, unknown>> {
  const data = parse(await readFile(join(root, 'pyproject.toml'), 'utf8')) as { tool: { uv: { sources: Record<string, unknown> } } };
  return data.tool.uv.sources;
}

describe('linkFramework', () => {
  it('links each framework npm package of node_modules to its checkout folder', async () => {
    const [root, checkout] = [await linkProject(), await frameworkCheckout()];
    const calls: string[][] = [];
    expect(await linkFramework(root, checkout, options(calls).opts)).toBe(0);
    const scope = join(root, 'node_modules', '@launchwrighthq');
    expect(await readlink(join(scope, 'queue'))).toBe(join(checkout, 'modules', 'queue', 'ts'));
    expect(await readlink(join(scope, 'cli'))).toBe(join(checkout, 'cli'));
    expect((await lstat(join(scope, 'theme-x'))).isSymbolicLink()).toBe(false);
    expect(calls).toEqual([['npm', 'install'], ['uv', 'sync', '--all-packages']]);
  });

  it('sets the uv source of each launchwright package to its checkout folder', async () => {
    const [root, checkout] = [await linkProject(), await frameworkCheckout()];
    await linkFramework(root, checkout, options([]).opts);
    const path = (m: string): string => relative(root, join(checkout, 'modules', m, 'py'));
    expect(await sources(root)).toEqual({
      'launchwright-queue': { path: path('queue'), editable: true },
      'launchwright-kernel': { path: path('kernel'), editable: true },
      'local-tool': { path: 'tools/local' },
    });
  });

  it('refuses a folder that is not a framework checkout', async () => {
    const root = await linkProject();
    await expect(linkFramework(root, root, options([]).opts)).rejects.toThrow('is not a framework checkout: it has no modules/kernel/module.toml');
  });

  it('refuses a checkout whose CLI has no build when the project uses the CLI', async () => {
    const [root, checkout] = [await linkProject(), await frameworkCheckout()];
    await rm(join(checkout, 'cli', 'dist'), { recursive: true });
    await expect(linkFramework(root, checkout, options([]).opts)).rejects.toThrow('cli has no dist/main.mjs');
    expect(existsSync(join(root, LINK_FILE))).toBe(false);
  });
});

describe('restorePins', () => {
  it('writes back the pinned uv sources and installs the npm packages again', async () => {
    const [root, checkout] = [await linkProject(), await frameworkCheckout()];
    await linkFramework(root, checkout, options([]).opts);
    const calls: string[][] = [];
    const { lines, opts } = options(calls);
    expect(await restorePins(root, opts)).toBe(0);
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toBe(PROJECT_PYPROJECT);
    expect((await lstat(join(root, 'node_modules', '@launchwrighthq', 'queue'))).isSymbolicLink()).toBe(false);
    expect(existsSync(join(root, LINK_FILE))).toBe(false);
    expect(calls).toEqual([['npm', 'install'], ['uv', 'sync', '--all-packages']]);
    expect(lines).toEqual([`restored the pinned packages; link mode is off (it linked ${checkout})`]);
  });

  it('keeps the first pins when a project links twice', async () => {
    const [root, checkout] = [await linkProject(), await frameworkCheckout()];
    await linkFramework(root, checkout, options([]).opts);
    await linkFramework(root, checkout, options([]).opts);
    await restorePins(root, options([]).opts);
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toBe(PROJECT_PYPROJECT);
  });

  it('refuses path sources into a checkout when the link state is missing', async () => {
    const [root, checkout] = [await linkProject(), await frameworkCheckout()];
    await linkFramework(root, checkout, options([]).opts);
    await rm(join(root, LINK_FILE));
    await expect(restorePins(root, options([]).opts)).rejects.toThrow('pyproject.toml links launchwright-kernel, launchwright-queue to a framework checkout');
  });

  it('installs a project that was never linked with no change to its files', async () => {
    const root = await linkProject();
    await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    const calls: string[][] = [];
    const { lines, opts } = options(calls);
    expect(await restorePins(root, opts)).toBe(0);
    expect(calls).toEqual([['pnpm', 'install'], ['uv', 'sync', '--all-packages']]);
    expect(lines).toEqual([]);
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toBe(PROJECT_PYPROJECT);
  });

  it('syncs every workspace member with --locked when uv.lock exists', async () => {
    const root = await linkProject();
    await writeFile(join(root, 'uv.lock'), 'version = 1\n');
    const calls: string[][] = [];
    expect(await restorePins(root, options(calls).opts)).toBe(0);
    expect(calls).toEqual([['npm', 'install'], ['uv', 'sync', '--all-packages', '--locked']]);
  });
});

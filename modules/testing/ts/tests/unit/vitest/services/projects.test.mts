import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QA_LIBRARY, workspaceGlobs, workspacePackages } from '../../../../src/vitest/services/projects.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { writeTree } from '../../../support/tree.mts';

describe('workspaceGlobs', () => {
  it('reads the packages of pnpm-workspace.yaml first', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n', 'package.json': '{ "workspaces": ["apps/*"] }\n' });
    expect(workspaceGlobs(root)).toEqual(['modules/*/ts']);
  });

  it('reads the workspaces of package.json in a project without pnpm-workspace.yaml', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'package.json': '{ "workspaces": ["apps/*", "packages/*"] }\n' });
    expect(workspaceGlobs(root)).toEqual(['apps/*', 'packages/*']);
  });

  it('reads the packages of the object form of workspaces', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'package.json': '{ "workspaces": { "packages": ["apps/*"], "nohoist": [] } }\n' });
    expect(workspaceGlobs(root)).toEqual(['apps/*']);
  });

  it('adds the project root with tests/ as the last package', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'package.json': '{ "name": "shop", "workspaces": ["apps/*"] }\n', 'apps/api/package.json': '{ "name": "@shop/api" }\n', 'tests/integration/flow.test.mts': '' });
    expect(workspacePackages(root)).toEqual([
      { name: '@shop/api', dir: join(root, 'apps/api') },
      { name: 'shop', dir: root },
    ]);
  });

  it('leaves out a root without tests/', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'package.json': '{ "name": "shop", "workspaces": ["apps/*"] }\n', 'apps/api/package.json': '{ "name": "@shop/api" }\n' });
    expect(workspacePackages(root).map((p) => p.name)).toEqual(['@shop/api']);
  });

  it('names the file when package.json is no valid JSON', async () => {
    const root = await tmpDir();
    await writeTree(root, { 'package.json': '{ "workspaces": [' });
    expect(() => workspaceGlobs(root)).toThrow(expect.objectContaining({ code: 'testing.layout', message: expect.stringContaining(join(root, 'package.json')) }));
  });
});

describe('QA_LIBRARY', () => {
  it('matches a file of the QA library in the pnpm store and no other scoped package', () => {
    expect(QA_LIBRARY.test('/repo/node_modules/.pnpm/@launchwrighthq+qa@1/node_modules/@launchwrighthq/qa/dist/world.js')).toBe(true);
    expect(QA_LIBRARY.test('/repo/node_modules/@launchwrighthq/qa/src/index.mts')).toBe(true);
    expect(QA_LIBRARY.test('/repo/node_modules/@launchwrighthq/qa-device/src/index.mts')).toBe(false);
    expect(QA_LIBRARY.test('/repo/node_modules/@launchwrighthq/kernel/dist/index.mjs')).toBe(false);
  });
});

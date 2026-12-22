import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planTests } from '../../../src/services/plan.mts';
import { repoPackages, repoTestFiles } from '../../../src/services/repo.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

describe('repoPackages', () => {
  it('follows a dependency of an npm workspace, whose range names no workspace protocol', async () => {
    const root = await tmpDir();
    await put(root, {
      'package.json': '{ "name": "shop", "workspaces": ["apps/*", "packages/*"] }\n',
      'package-lock.json': '{ "lockfileVersion": 3 }\n',
      'apps/api/package.json': '{ "name": "@shop/api", "dependencies": { "@shop/core": "*", "hono": "^4.0.0" } }\n',
      'packages/core/package.json': '{ "name": "@shop/core", "devDependencies": { "@shop/util": "^1.0.0" } }\n',
      'packages/util/package.json': '{ "name": "@shop/util", "version": "1.0.0" }\n',
    });
    expect(repoPackages(root).map((p) => [p.name, p.deps])).toEqual([
      ['@shop/api', ['@shop/core']],
      ['@shop/core', ['@shop/util']],
      ['@shop/util', []],
    ]);
  });
});

describe('repoTestFiles', () => {
  it('maps an e2e file of the e2e tier to Playwright and the plan of --tier e2e holds it', async () => {
    const root = await tmpDir();
    await put(root, {
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'apps/web/package.json': '{ "name": "web" }\n',
      'apps/web/tests/e2e/checkout.e2e.mts': '',
      'apps/web/tests/unit/stray.e2e.mts': '',
      'apps/web/tests/unit/cart.test.mts': '',
    });
    const packages = repoPackages(root);
    const files = repoTestFiles(root, packages);
    expect(files).toEqual([
      { path: 'apps/web/tests/e2e/checkout.e2e.mts', tier: 'e2e', runner: 'playwright' },
      { path: 'apps/web/tests/unit/cart.test.mts', tier: 'unit', runner: 'vitest' },
    ]);
    const sel = { paths: [], names: ['web'], tiers: ['e2e' as const], all: false, ci: false, live: [] };
    expect(planTests(sel, { packages, files, changes: { base: 'main', files: [] } })).toMatchObject({ tiers: ['e2e'], files: ['apps/web/tests/e2e/checkout.e2e.mts'] });
  });
});

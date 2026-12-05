import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { moduleRootOf, tierOf } from '../../../src/services/tiers.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

describe('tierOf', () => {
  it('reads the tier from the folder after tests', () => {
    expect(tierOf('/repo/modules/queue/ts/tests/unit/services/lease.test.mts')).toBe('unit');
    expect(tierOf('/repo/modules/queue/ts/tests/integration/lease.test.mts')).toBe('integration');
    expect(tierOf('/repo/apps/client/tests/e2e/checkout.e2e.mts')).toBe('e2e');
  });

  it('gives null for a file outside a tier folder', () => {
    expect(tierOf('/repo/modules/queue/tests/lease.test.mts')).toBeNull();
    expect(tierOf('/repo/modules/queue/ts/tests/support/git-repo.mts')).toBeNull();
    expect(tierOf('/repo/tools/release/pack.test.mts')).toBeNull();
  });

  it('uses the last tests folder of the path', () => {
    expect(tierOf('/tmp/tests/x/pkg/tests/guards/env.test.mts')).toBe('guards');
  });
});

describe('moduleRootOf', () => {
  it('finds the nearest folder with module.toml', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'ts', 'tests', 'unit'), { recursive: true });
    await writeFile(join(root, 'module.toml'), 'name = "demo"\n');
    expect(moduleRootOf(join(root, 'ts', 'tests', 'unit', 'a.test.mts'))).toBe(root);
  });

  it('falls back to the folder with pnpm-workspace.yaml', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'apps', 'api', 'tests', 'unit'), { recursive: true });
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
    expect(moduleRootOf(join(root, 'apps', 'api', 'tests', 'unit', 'a.test.mts'))).toBe(root);
  });
});

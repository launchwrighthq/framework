import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkFramework } from '../../../src/services/link-install.mts';
import { linkModeCheck } from '../../../src/services/link-mode.mts';
import { frameworkCheckout, installSpawner, linkProject } from '../../support/framework-checkout.mts';

async function linked(): Promise<{ root: string; checkout: string }> {
  const [root, checkout] = [await linkProject(), await frameworkCheckout()];
  await linkFramework(root, checkout, { spawner: installSpawner([]), env: {}, out: () => undefined });
  return { root, checkout };
}

describe('linkModeCheck', () => {
  it('reports a linked project with its packages and checkout', async () => {
    const { root, checkout } = await linked();
    const report = await linkModeCheck(root, { branch: 'feat/port' });
    expect(report).toMatchObject({
      linked: true,
      framework: checkout,
      npm: ['@launchwrighthq/cli', '@launchwrighthq/kernel', '@launchwrighthq/queue'],
      python: ['launchwright-kernel', 'launchwright-queue'],
      summary: `link mode: on, 3 npm and 2 Python packages from ${checkout}`,
      findings: [],
    });
  });

  it('fails link mode on the release branch', async () => {
    const { root } = await linked();
    const report = await linkModeCheck(root, { branch: 'release', releaseBranch: 'release' });
    expect(report.findings).toEqual([
      { file: 'pyproject.toml', rule: 'link.release-branch', message: 'link mode is on in branch release, the release branch; run lw install without LW_FRAMEWORK_DIR to restore the pinned packages' },
    ]);
  });

  it('reports link mode off for a project with pinned packages', async () => {
    const root = await linkProject();
    expect(await linkModeCheck(root, { branch: 'main' })).toEqual({ linked: false, framework: null, npm: [], python: [], summary: 'link mode: off', findings: [] });
  });

  it('reports a project inside the framework repo as its workspace', async () => {
    const checkout = await frameworkCheckout();
    expect((await linkModeCheck(join(checkout, 'cli'), { branch: 'main' })).summary).toBe('link mode: off (framework workspace)');
  });
});

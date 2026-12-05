import { join } from 'node:path';
import { allApps, checkImageCoverage, ENVIRONMENTS_FILE, imagesStepConfig, loadEnvironments, pickEnvironment, readReleaseApps } from '@launchwrighthq/deploy';
import { describe, expect, it } from 'vitest';
import { deployCommit } from '../support/deploy-commit.mts';
import { PLAYGROUND } from '../support/playground.mts';

describe('checkImageCoverage', () => {
  it('finds every app and package folder of the playground in an image input or an ignore glob', async () => {
    const environment = pickEnvironment(await loadEnvironments(join(PLAYGROUND, ENVIRONMENTS_FILE)), 'test');
    const images = imagesStepConfig.parse(environment.steps.find((s) => s.kind === 'images')?.settings);
    const apps = allApps(await readReleaseApps(PLAYGROUND, images.targetsFile, environment.targets));
    const { tree, git } = await deployCommit();
    expect(await checkImageCoverage({ git, commit: tree, apps, inputs: images.inputs, ignore: images.ignore })).toEqual([]);
  });
});

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { deployHealthTargets, mergeTargets } from '../../../../src/status/services/deploy-targets.mts';

const ENVIRONMENTS = `[environments.production]
targets = ["prod"]

[[environments.production.steps]]
kind = "verify"
health = ["https://api.acme.test/health", "https://acme.test/health"]

[environments.staging]
targets = ["stage"]

[[environments.staging.steps]]
kind = "release"

[environments.eu-west]
extends = "production"
`;

const TARGETS = `project = "acme"

[targets.prod]
driver = "compose-ssh"
app = "web"
`;

describe('deployHealthTargets', () => {
  it('names each verify health URL <app>-<env>, inherited ones included, and reads none without the files', async () => {
    const root = await tmpDir();
    expect(await deployHealthTargets(root)).toEqual([]);
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy/environments.toml'), ENVIRONMENTS);
    await writeFile(join(root, 'deploy/targets.toml'), TARGETS);
    expect(await deployHealthTargets(root)).toEqual([
      { name: 'web-production', url: 'https://api.acme.test/health', expect: 200 },
      { name: 'web-production-2', url: 'https://acme.test/health', expect: 200 },
      { name: 'web-eu-west', url: 'https://api.acme.test/health', expect: 200 },
      { name: 'web-eu-west-2', url: 'https://acme.test/health', expect: 200 },
    ]);
  });

  it('throws the deploy error for an environments file that the deploy module refuses', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy/environments.toml'), '[environments.production]\nextends = "nowhere"\n');
    await expect(deployHealthTargets(root)).rejects.toMatchObject({ code: 'deploy.environments.invalid' });
  });
});

describe('mergeTargets', () => {
  it('keeps a config target over a deploy target of the same name or URL', () => {
    const config = [{ name: 'web-production', url: 'https://other.test/health', expect: 204 }];
    const deploy = [
      { name: 'web-production', url: 'https://api.acme.test/health', expect: 200 },
      { name: 'web-production-2', url: 'https://other.test/health', expect: 200 },
      { name: 'web-staging', url: 'https://stage.acme.test/health', expect: 200 },
    ];
    expect(mergeTargets(config, deploy).map((t) => t.name)).toEqual(['web-production', 'web-staging']);
  });
});

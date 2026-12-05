import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as deploy from '@launchwrighthq/deploy';
import { type App, createApp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type DeployPeer, loadDeployFacts } from '../../../src/index.mts';

/** The real package fits the local interface, so a change of the deploy API fails the type check. */
const PEER: DeployPeer = deploy;

const ENVIRONMENTS = `
[environments.production]
branch = "main"
runner = "ubicloud-standard-4"
targets = ["web"]

[[environments.production.steps]]
kind = "fake"
name = "images"
requires = ["GHCR_TOKEN", "GHCR_USER"]

[[environments.production.steps]]
kind = "fake"
name = "network"
requires = ["TAILSCALE_AUTHKEY"]

[environments.staging]
extends = "production"
branch = "staging"
runner = "github"
targets = []

[environments.preview]
extends = "production"
`;

const TARGETS = `
project = "acme"

[targets.web]
driver = "compose-ssh"
`;

async function project(files: Record<string, string>): Promise<string> {
  const root = await tmpDir();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), text);
  }
  return root;
}

async function deployApp(): Promise<App> {
  const app = createApp({ providers: [deploy.deployProvider], config: { deploy: {} } });
  await app.boot();
  return app;
}

describe('loadDeployFacts', () => {
  it('gives each environment with its branch and runner, in file order', async () => {
    const root = await project({ 'deploy/environments.toml': ENVIRONMENTS, 'deploy/targets.toml': TARGETS });
    const facts = await loadDeployFacts(await deployApp(), root);
    expect(facts?.environments).toEqual([
      { name: 'production', branch: 'main', runner: 'ubicloud-standard-4' },
      { name: 'staging', branch: 'staging', runner: 'github' },
      { name: 'preview', runner: 'ubicloud-standard-4' },
    ]);
  });

  it('collects the keys of the steps and of the target drivers of an environment', async () => {
    const root = await project({ 'deploy/environments.toml': ENVIRONMENTS, 'deploy/targets.toml': TARGETS });
    const facts = await loadDeployFacts(await deployApp(), root, async () => PEER);
    expect(await facts?.requiredKeys('production')).toEqual(['DEPLOY_SSH_KEY', 'GHCR_TOKEN', 'GHCR_USER', 'TAILSCALE_AUTHKEY']);
    expect(await facts?.requiredKeys('staging')).toEqual(['GHCR_TOKEN', 'GHCR_USER', 'TAILSCALE_AUTHKEY']);
  });

  it('marks an environment that has a step of kind network or infra', async () => {
    const file = '[environments.production]\nbranch = "main"\n\n[[environments.production.steps]]\nkind = "network"\n\n[[environments.production.steps]]\nkind = "infra"\nroots = ["infra/web"]\n\n[environments.preview]\n\n[[environments.preview.steps]]\nkind = "release"\n';
    const facts = await loadDeployFacts(await deployApp(), await project({ 'deploy/environments.toml': file }));
    expect(facts?.environments).toEqual([
      { name: 'production', branch: 'main', runner: 'github', network: true, infra: true },
      { name: 'preview', runner: 'github' },
    ]);
  });

  it('gives null for a project without an environments file', async () => {
    const root = await project({ 'README.md': 'demo\n' });
    expect(await loadDeployFacts(await deployApp(), root)).toBeNull();
  });

  it('gives null when the deploy module is not installed', async () => {
    const root = await project({ 'deploy/environments.toml': ENVIRONMENTS });
    expect(await loadDeployFacts(await deployApp(), root, async () => undefined)).toBeNull();
  });

  it('refuses an environments file that does not parse, with the deploy error', async () => {
    const root = await project({ 'deploy/environments.toml': '[environments.production]\nbranch = 1\n' });
    await expect(loadDeployFacts(await deployApp(), root)).rejects.toMatchObject({ code: 'deploy.environments.invalid' });
  });
});

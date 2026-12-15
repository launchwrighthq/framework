import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { allApps, readReleaseApps } from '../../../src/services/release-apps.mts';

const TARGETS = [
  'project = "acme"',
  '[targets.main]\ndriver = "compose-ssh"\nhosts = ["host-0"]\n[targets.main.services.web]\nport = 3000',
  '[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }',
  '[servers.host-0]\nhost = "h0"',
].join('\n');

describe('readReleaseApps', () => {
  it('gives no app for an ssh-nodes target, so its default app asks for no image', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
    const release = await readReleaseApps(root, 'deploy/targets.toml', ['main', 'gateways']);
    expect([release.byTarget, release.images, allApps(release)]).toEqual([{ main: ['api'] }, { main: [] }, ['api']]);
  });
});

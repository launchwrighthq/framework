import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { imageCodeWatch, imagePaths, poolTargets, publishOverlay, repositoryOf, type RunResult } from '../../../src/services/dev-fleet-watch.mts';

const IMAGES = `[target.gpu]
base = "cu128"

[target.vision]
base = "cu128"
repository = "ghcr.io/acme/vision"
`;
const PUBLISHED = 'published gpu 0123456789ab/ba9876543210 2048 bytes gpu-overlays/gpu/0123456789ab/ba9876543210.tar.gz\n';

/** A project with the code path src/ and the recipe folder gpu/ with images.toml. */
async function project(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'src', 'app'), { recursive: true });
  await mkdir(join(root, 'gpu'), { recursive: true });
  await writeFile(join(root, 'src', 'app', 'host.py'), 'print("v1")\n');
  await writeFile(join(root, 'gpu', 'images.toml'), IMAGES);
  return root;
}

/** A runner that records each call and gives `answer`. */
function recorder(answer: RunResult) {
  const calls: string[][] = [];
  return { calls, run: async (args: string[]) => (calls.push(args), answer) };
}

describe('repositoryOf', () => {
  it('drops the tag and the digest and keeps a registry port', () => {
    expect([repositoryOf('ghcr.io/acme/app-gpu:img-1-2'), repositoryOf('ghcr.io/acme/app-gpu@sha256:ab'), repositoryOf('localhost:5000/app')]).toEqual(['ghcr.io/acme/app-gpu', 'ghcr.io/acme/app-gpu', 'localhost:5000/app']);
  });
});

describe('poolTargets', () => {
  it('maps each target to the pools whose image is in its repository', async () => {
    const root = await project();
    const plan = {
      shapes: { small: { image: 'ghcr.io/acme/app-gpu:current' } },
      pools: { speech: { shape: 'small' }, chat: { shape: 'small', image: 'ghcr.io/acme/vision@sha256:00' }, other: { shape: 'small', image: 'docker.io/x/y' } },
    };
    const section = { repository: 'ghcr.io/acme/app' };
    expect(await poolTargets(imagePaths(root, section), section, plan, ['speech', 'chat', 'other'])).toEqual({ gpu: ['speech'], vision: ['chat'] });
  });

  it('gives no target without images.toml', async () => {
    expect(await poolTargets(imagePaths(await tmpDir(), {}), {}, { shapes: {}, pools: {} }, [])).toEqual({});
  });
});

describe('publishOverlay', () => {
  it('runs lw-gpu update and gives the halves of the published overlay', async () => {
    const { run, calls } = recorder({ code: 0, stdout: PUBLISHED, stderr: '' });
    expect(await publishOverlay(run, '/c.toml', 'gpu')).toEqual({ base: '0123456789ab', code: 'ba9876543210' });
    expect(calls).toEqual([['lw-gpu', '--config', '/c.toml', 'update', 'gpu']]);
  });

  it('fails with gpu.fleet.publish when the update fails', async () => {
    const { run } = recorder({ code: 2, stdout: '', stderr: 'error gpu-image.config.invalid: cannot read config\n' });
    await expect(publishOverlay(run, '/c.toml', 'gpu')).rejects.toMatchObject({ code: 'gpu.fleet.publish' });
  });
});

describe('imageCodeWatch', () => {
  const plan = { shapes: { small: { image: 'ghcr.io/acme/app-gpu:current' } }, pools: { speech: { shape: 'small' } } };
  const sections: Record<string, Record<string, unknown>> = { 'gpu-image': { repository: 'ghcr.io/acme/app' }, storage: { default: 'local' } };

  it('watches the code and the recipes of the targets of the pools and publishes with the config of the run', async () => {
    const root = await project();
    const dir = await tmpDir();
    const watch = await imageCodeWatch({ root, installed: ['gpu', 'gpu-image'], sectionOf: (m) => sections[m] ?? {}, plan, pools: ['speech'], dir });
    if (watch === undefined || typeof watch === 'string') throw new Error(`no code watch: ${String(watch)}`);
    expect([watch.code, watch.base, watch.targets]).toEqual([[join(root, 'src')], [join(root, 'gpu')], { gpu: ['speech'] }]);
    const { run, calls } = recorder({ code: 0, stdout: PUBLISHED, stderr: '' });
    expect(await watch.publish('gpu', run)).toBe('ba9876543210');
    const config = join(dir, 'gpu-image.config.toml');
    expect(calls).toEqual([['lw-gpu', '--config', config, 'update', 'gpu']]);
    expect(await readFile(config, 'utf8')).toContain('repository = "ghcr.io/acme/app"');
    expect(watch.baseChanged('gpu')).toBe('base changed for gpu: run lw gpu build gpu; hosts keep the old base');
  });

  it('gives no watch without module gpu-image, and the reason when no target serves a pool', async () => {
    const root = await project();
    const base = { root, sectionOf: (m: string) => sections[m] ?? {}, plan, dir: await tmpDir() };
    expect(await imageCodeWatch({ ...base, installed: ['gpu'], pools: ['speech'] })).toBeUndefined();
    expect(await imageCodeWatch({ ...base, installed: ['gpu', 'gpu-image'], pools: [] })).toBe('no gpu-image target serves a pool of this run');
  });
});

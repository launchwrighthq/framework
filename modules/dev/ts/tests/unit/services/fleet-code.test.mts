import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { FleetRunner, TreeWatcher } from '../../../src/index.mts';
import { startCodeWatch } from '../../../src/services/fleet-code.mts';
import { CODE_WATCH_DEBOUNCE_MS } from '../../../src/config.mts';
import type { CodeWatch } from '../../../src/services/fleet-watch.mts';
import { prepare } from '../../../src/services/prepare.mts';
import { TWO_GPUS } from '../../support/host.mts';
import { installModules } from '../../support/modules.mts';
import { testProject } from '../../support/project.mts';

const REPOSITORY = 'ghcr.io/acme/app';
const GPU = { plan: { shapes: { small: { vramGb: 24, image: `${REPOSITORY}-gpu:current` } }, pools: { speech: { shape: 'small', services: ['speech.transcribe'] } } } };
const CONFIG = {
  modules: { gpu: GPU, 'gpu-image': { repository: REPOSITORY } },
  dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' } },
};
const PUBLISHED = 'published gpu 0123456789ab/ba9876543210 2048 bytes gpu-overlays/gpu/0123456789ab/ba9876543210.tar.gz\n';

const watches: CodeWatch[] = [];
afterEach(async () => {
  for (const w of watches.splice(0)) await w.stop();
});

async function watchedProject(config: Record<string, unknown> = CONFIG) {
  const t = await testProject();
  await installModules(t.root, ['gpu']);
  await mkdir(join(t.root, 'gpu'), { recursive: true });
  await mkdir(join(t.root, 'src'), { recursive: true });
  await writeFile(join(t.root, 'gpu', 'images.toml'), '[target.gpu]\nbase = "cu128"\n');
  await writeFile(join(t.root, 'src', 'host.py'), 'print("v1")\n');
  const clock = fakeClock('2026-11-19T10:00:00Z');
  const fire: Array<() => void> = [];
  const watchTree: TreeWatcher = (_paths, onEvent) => (fire.push(onEvent), { stop: () => undefined });
  const calls: string[][] = [];
  const fleetRunner: FleetRunner = async (args) => (calls.push(args), { code: 0, stdout: PUBLISHED, stderr: '' });
  const ctx = t.ctx({ config, clock, watchTree, fleetRunner, gpuProbe: TWO_GPUS });
  const dir = await tmpDir();
  return { t, ctx, clock, fire, calls, dir };
}

describe('startCodeWatch', () => {
  it('publishes the target of the pools of the run with the lw-gpu config of the run', async () => {
    const { t, ctx, clock, fire, calls, dir } = await watchedProject();
    const got: Array<[string[], string]> = [];
    const w = await startCodeWatch(ctx, await prepare(ctx, { fleet: 'local' }), dir, async (pools, code) => void got.push([pools, code]));
    watches.push(w!);
    await writeFile(join(t.root, 'src', 'host.py'), 'print("v2")\n');
    fire.forEach((f) => f());
    await clock.advance(CODE_WATCH_DEBOUNCE_MS);
    await w!.stop();
    const config = join(dir, 'gpu-image.config.toml');
    expect(calls).toEqual([['lw-gpu', '--config', config, 'update', 'gpu']]);
    expect(got).toEqual([[['speech'], 'ba9876543210']]);
    expect(await readFile(config, 'utf8')).toContain(`repository = "${REPOSITORY}"`);
  });

  it('publishes after the quiet time of dev.fleet.watchDebounceMs', async () => {
    const { t, ctx, clock, fire, calls, dir } = await watchedProject({ ...CONFIG, dev: { ...CONFIG.dev, fleet: { watchDebounceMs: 2_000 } } });
    const w = await startCodeWatch(ctx, await prepare(ctx, { fleet: 'local' }), dir, async () => undefined);
    watches.push(w!);
    await writeFile(join(t.root, 'src', 'host.py'), 'print("v2")\n');
    fire.forEach((f) => f());
    await clock.advance(2_000);
    await w!.stop();
    expect(calls).toHaveLength(1);
  });

  it('starts no watch in serve mode or with dev.fleet.watch false', async () => {
    const { ctx, dir } = await watchedProject();
    const off = await watchedProject({ ...CONFIG, dev: { ...CONFIG.dev, fleet: { watch: false } } });
    expect(await startCodeWatch(ctx, await prepare(ctx, {}), dir, async () => undefined)).toBeUndefined();
    expect(await startCodeWatch(off.ctx, await prepare(off.ctx, { fleet: 'local' }), off.dir, async () => undefined)).toBeUndefined();
  });
});

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { deployRun, type RunOutcome } from '../../../src/index.mts';
import { ciRun } from '../../../src/services/deploy-run.mts';
import { fakeGit } from '../../support/fake-git.mts';
import { type PipelineWorld, type PipelineWorldInput, pipelineWorld } from '../../support/pipeline-world.mts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'environments');

const EVERY_KIND = `[environments.production]
branch = "main"
targets = ["web"]

[[environments.production.steps]]
kind = "network"

[[environments.production.steps]]
kind = "infra"
roots = ["infra/data"]

[[environments.production.steps]]
kind = "images"
repository = "ghcr.io/acme"

[[environments.production.steps]]
kind = "migrate"

[[environments.production.steps]]
kind = "prepare"

[[environments.production.steps]]
kind = "release"

[[environments.production.steps]]
kind = "verify"
health = ["https://acme.example/healthz"]

[[environments.production.steps]]
kind = "command"
run = "pnpm run smoke"
`;

/** A plan run of `environment` in the world. `extra` adds keys to the run key set, such as `CI`. */
async function plan(world: PipelineWorld, environment: string, extra: Record<string, string> = {}): Promise<RunOutcome & { out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const values = { ...world.keys(environment), ...extra };
  const outcome = await deployRun({
    environment,
    apply: false,
    allowUnpushed: false,
    breakLock: false,
    keys: { values, operatorKeys: Object.keys(world.keys(environment)) },
    root: world.root,
    targetsFile: 'deploy/targets.toml',
    steps: world.steps,
    git: fakeGit(),
    clock: fakeClock('2026-11-27T10:12:00Z'),
    hostname: 'laptop',
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { ...outcome, out, err };
}

describe('deployRun', () => {
  it('gives a laptop run and a CI run of one commit the same steps and plans', async () => {
    const input: PipelineWorldInput = { environments: EVERY_KIND, project: 'acme', apps: { web: ['api', 'web'] } };
    const laptopWorld = await pipelineWorld(input);
    const ciWorld = await pipelineWorld(input);
    const laptop = await plan(laptopWorld, 'production');
    const ci = await plan(ciWorld, 'production', { CI: 'true' });
    expect([laptop.code, laptop.record.host, ci.code, ci.record.host]).toEqual([0, 'laptop', 0, 'ci']);
    expect(laptopWorld.plans.map((p) => p.kind)).toEqual(['network', 'infra', 'images', 'migrate', 'prepare', 'release', 'verify', 'command']);
    expect(ciWorld.plans).toEqual(laptopWorld.plans);
    expect(ci.record.steps).toEqual(laptop.record.steps);
    expect(ci.out).toEqual(laptop.out);
  });

  it.each<{ file: string; apps: Record<string, string[]>; projectKinds: string[]; steps: string[]; images: Record<string, string> }>([
    {
      file: 'vm-hosts',
      apps: { control: ['api'], workers: ['worker'] },
      projectKinds: ['vm', 'postgres-host', 'host-files'],
      steps: ['vms', 'postgres', 'host-files', 'images', 'prepare', 'migrate', 'release', 'verify'],
      images: { api: 'build', worker: 'build' },
    },
    {
      file: 'terraform-boxes',
      apps: { web: ['api', 'web'], staging: ['api', 'web'] },
      projectKinds: ['ssh-boxes', 'workers'],
      steps: ['gate', 'infra', 'images', 'migrate', 'boxes', 'release', 'edges', 'verify'],
      images: { api: 'build', web: 'build' },
    },
    {
      file: 'image-inputs',
      apps: { fleet: ['render', 'worker'] },
      projectKinds: [],
      steps: ['images', 'release', 'verify'],
      images: { render: 'build', worker: 'build' },
    },
  ])('plans the $file fixture environment clean with fake project steps', async ({ file, apps, projectKinds, steps, images }) => {
    const environments = await readFile(join(FIXTURES, `${file}.toml`), 'utf8');
    const world = await pipelineWorld({ environments, project: file, apps, projectKinds, files: { 'models/render/weights.txt': 'w\n', 'prompts/system.md': 'p\n' } });
    const r = await plan(world, 'production');
    expect([r.code, r.err]).toEqual([0, []]);
    expect(r.record.steps.map((s) => `${s.name} ${s.state}`)).toEqual(steps.map((s) => `${s} planned`));
    const record = r.record.steps.find((s) => s.name === 'images')?.images as Record<string, string>;
    expect(Object.fromEntries(Object.entries(record).map(([app, line]) => [app, line.split(' ')[0]]))).toEqual(images);
  });
});

describe('ciRun', () => {
  const github = { GITHUB_RUN_ID: '4242', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/app' };

  it('builds the GitHub run block from the three run keys', () => {
    expect(ciRun(github)).toEqual({ provider: 'github', runId: '4242', url: 'https://github.com/acme/app/actions/runs/4242' });
  });

  it('gives no block when one of the three keys is missing or empty', () => {
    expect([ciRun({ ...github, GITHUB_RUN_ID: '' }), ciRun({ GITHUB_RUN_ID: '4242', GITHUB_REPOSITORY: 'acme/app' }), ciRun({ CI: 'true' })]).toEqual([undefined, undefined, undefined]);
  });

  it('puts the block in the record of a run with the keys', async () => {
    const world = await pipelineWorld({ environments: EVERY_KIND, project: 'acme', apps: { web: ['api', 'web'] } });
    const r = await plan(world, 'production', github);
    expect(r.record.ci).toEqual(ciRun(github));
  });
});

// A project folder and a step manager whose built-in kinds run on fakes, for whole-run tests.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createContainer } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import {
  CommandStep,
  type DeployStep,
  DeployStepManager,
  type Environment,
  FakeStep,
  ImagesStep,
  InfraStep,
  MigrateStep,
  type NodeStatus,
  parseEnvironments,
  PrepareStep,
  type ReleaseService,
  ReleaseStep,
  type StepPlan,
  TailscaleStep,
  VerifyStep,
} from '../../src/index.mts';
import { FakeMigrations, FakeProcesses, FakeRegistry, FakeTailnet, FakeTerraform } from '../../src/testing/index.mts';
import { HEAD_SHA } from './fake-git.mts';
import { FakeGitTree } from './git-tree.mts';
import { memoryNodes } from './step-worlds.mts';

export interface PipelineWorldInput {
  /** The text of `deploy/environments.toml`. */
  environments: string;
  /** `project` of the targets file. */
  project: string;
  /** The apps of each target. Each app gets a node image under `apps/<app>`. */
  apps: Record<string, string[]>;
  /** Project step kinds that the world adds with extend, each as a FakeStep. */
  projectKinds?: string[];
  /** Files that the deploy commit holds besides the apps. */
  files?: Record<string, string>;
}

export interface PipelineWorld {
  root: string;
  steps: DeployStepManager;
  /** The kind and the plan of each step, in run order. */
  plans: Array<{ kind: string; plan: StepPlan }>;
  /** A value for each key that the steps of `environment` require. */
  keys(environment: string): Record<string, string>;
}

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

/** The deploy commit: a pnpm project with one node image per app. */
function commitFiles(input: PipelineWorldInput): Record<string, string> {
  const apps = [...new Set(Object.values(input.apps).flat())];
  const files: Record<string, string> = {
    'package.json': json({ name: input.project, private: true }),
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'contracts/apps.json': json({ apps: Object.fromEntries(apps.map((a) => [a, { runtime: 'node', path: `apps/${a}`, processes: {} }])) }),
  };
  for (const a of apps) {
    files[`apps/${a}/package.json`] = json({ name: `@${input.project}/${a}` });
    files[`apps/${a}/Dockerfile`] = 'FROM node:22\n';
  }
  return { ...files, ...input.files };
}

/** Targets in memory that run no release yet: each plan updates one node per target. */
function memoryTargets(apps: Record<string, string[]>): ReleaseService & { nodes(target: string): NodeStatus[] } {
  const nodes = (target: string): NodeStatus[] => [{ node: `${target}-1`, release: null, digest: null, healthy: true, containers: [] }];
  return {
    nodes,
    targetApps: async (name) => (apps[name] ?? []).map((a) => ({ name: a })),
    plan: async (name, input) => ({
      plan: { target: name, driver: 'memory', release: { id: input.id ?? '', image: '', digest: '' }, nodes: [{ node: `${name}-1`, action: 'update', from: null, to: input.id ?? '' }], notes: [] },
    }),
    apply: async (name, input) => ({ result: { target: name, release: input.id ?? '', status: 'applied', nodes: [{ node: `${name}-1`, outcome: 'updated' }] } }),
    status: async (name) => ({ nodes: nodes(name) }),
    rollback: async (name, to) => ({ result: { target: name, release: to, status: 'applied', nodes: [{ node: `${name}-1`, outcome: 'updated' }] } }),
  };
}

/** Writes each infra root of the file with an S3 backend, so the infra step plans it. */
async function writeInfraRoots(root: string, environments: Environment[]): Promise<void> {
  const roots = environments.flatMap((e) => e.steps.filter((s) => s.kind === 'infra').flatMap((s) => s.settings.roots as string[]));
  for (const r of roots) {
    await mkdir(join(root, r), { recursive: true });
    await writeFile(join(root, r, 'backend.tf'), 'terraform {\n  backend "s3" {}\n}\n');
  }
}

/**
 * A project folder with the environments file and a targets file of fake targets, and a step
 * manager whose built-in kinds take fake git, registry, Terraform, tailnet, database and shell.
 * The deploy commit is `HEAD_SHA` of `fakeGit`.
 */
export async function pipelineWorld(input: PipelineWorldInput): Promise<PipelineWorld> {
  const root = await tmpDir();
  const file = parseEnvironments(input.environments);
  await mkdir(join(root, 'deploy'));
  await writeFile(join(root, 'deploy', 'environments.toml'), input.environments);
  await writeFile(join(root, 'deploy', 'targets.toml'), `project = "${input.project}"\n${Object.keys(input.apps).map((t) => `\n[targets.${t}]\ndriver = "fake"\n`).join('')}`);
  await writeInfraRoots(root, Object.values(file.environments));
  const git = new FakeGitTree();
  git.commits.set(HEAD_SHA, commitFiles(input));
  const registry = new FakeRegistry();
  const targets = memoryTargets(input.apps);
  const releaseApps = async () => ({ project: input.project, byTarget: input.apps });
  const shell = new FakeProcesses().on(() => ({ stdout: 'done\n' }));
  const plans: PipelineWorld['plans'] = [];
  const recorded = (kind: string, make: (cfg: Record<string, unknown>) => DeployStep) => (cfg: Record<string, unknown>) => {
    const step = make(cfg);
    const plan = step.plan.bind(step);
    step.plan = async (ctx) => {
      const p = await plan(ctx);
      plans.push({ kind, plan: p });
      return p;
    };
    return step;
  };
  const steps = new DeployStepManager({ default: 'fake', drivers: {} }, createContainer())
    .extend('network', recorded('network', (cfg) => new TailscaleStep(cfg, { run: new FakeTailnet('tskey-auth-world').run })))
    .extend('infra', recorded('infra', (cfg) => new InfraStep(cfg, { terraform: () => new FakeTerraform() })))
    .extend('images', recorded('images', (cfg) => new ImagesStep(cfg, { git: () => git, registry: registry.opener(), releaseApps })))
    .extend('migrate', recorded('migrate', (cfg) => new MigrateStep(cfg, { run: new FakeMigrations(['0000_init.sql']).run })))
    .extend('prepare', recorded('prepare', (cfg) => new PrepareStep(cfg, { targets: memoryNodes(['n1']) })))
    .extend('release', recorded('release', (cfg) => new ReleaseStep(cfg, { deploy: targets })))
    .extend('verify', recorded('verify', (cfg) => new VerifyStep(cfg, { status: async (t) => targets.nodes(t), releaseApps, registry: registry.opener(), fetch: async () => new Response(null, { status: 200 }) })))
    .extend('command', recorded('command', (cfg) => new CommandStep(cfg, { run: shell.run })));
  for (const kind of input.projectKinds ?? []) steps.extend(kind, recorded(kind, (cfg) => new FakeStep(cfg)));
  return {
    root,
    steps,
    plans,
    keys(environment) {
      const env = file.environments[environment] as Environment;
      const required = env.steps.flatMap((s) => steps.forStep(env.name, s.name, s.kind, s.settings).requires());
      return Object.fromEntries(required.map((k) => [k, `${k.toLowerCase()}-value`]));
    },
  };
}

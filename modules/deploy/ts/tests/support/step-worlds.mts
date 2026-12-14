// In-memory worlds for the built-in steps network, infra, migrate, prepare, release, command and host-script.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeEqual } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { CommandStep } from '../../src/drivers/step/command.mts';
import type { DeployStep, RunContext } from '../../src/drivers/step/contract.mts';
import { type HostScriptRunner, HostScriptStep } from '../../src/drivers/step/host-script.mts';
import { InfraStep } from '../../src/drivers/step/infra.mts';
import { MigrateStep } from '../../src/drivers/step/migrate.mts';
import { TailscaleStep } from '../../src/drivers/step/network.mts';
import { type PrepareService, PrepareStep } from '../../src/drivers/step/prepare.mts';
import { type ReleaseService, ReleaseStep } from '../../src/drivers/step/release.mts';
import type { NodePreparer } from '../../src/drivers/target/contract.mts';
import type { ReleaseInput } from '../../src/services/deployer.mts';
import { SECRET_MARK } from '../../src/testing/contract.mts';
import { FakeMigrations, FakeProcesses, FakeTailnet } from '../../src/testing/fake-process.mts';
import { FakeTerraform } from '../../src/testing/fakes.mts';
import { stepContext } from '../../src/testing/step-contract.mts';

/** A step with the run context of its world. */
export interface StepWorld {
  step: DeployStep;
  context: (step: DeployStep) => RunContext & { lines: string[] };
}

/** The value of each key that `step` requires, each holding `SECRET_MARK`, as the contract gives them. */
const keyValues = (step: DeployStep): Record<string, string> => Object.fromEntries(step.requires().map((k) => [k, `${k}-${SECRET_MARK}`]));

export function networkWorld(): StepWorld {
  return { step: new TailscaleStep({}, { run: new FakeTailnet(`TAILSCALE_AUTHKEY-${SECRET_MARK}`).run }), context: (s) => stepContext({ env: keyValues(s) }) };
}

export function commandWorld(): StepWorld {
  const sh = new FakeProcesses().on(() => ({ stdout: 'edges synced\n' }));
  return { step: new CommandStep({ run: 'pnpm run edges', requires: ['CLOUDFLARE_API_TOKEN'] }, { run: sh.run }), context: (s) => stepContext({ env: keyValues(s) }) };
}

export function migrateWorld(): StepWorld {
  return { step: new MigrateStep({}, { run: new FakeMigrations(['0000_init.sql', '0001_orders.sql']).run }), context: (s) => stepContext({ env: keyValues(s) }) };
}

/** A project with one Terraform root, `infra/data`, with an S3 backend, over a FakeTerraform. */
export async function infraWorld(): Promise<StepWorld> {
  const root = await tmpDir();
  await mkdir(join(root, 'infra', 'data'), { recursive: true });
  await writeFile(join(root, 'infra', 'data', 'backend.tf'), 'terraform {\n  backend "s3" {}\n}\n');
  const tf = new FakeTerraform();
  tf.outputs = { database_host: 'db.internal' };
  const step = new InfraStep({ roots: ['infra/data'], requires: ['DIGITALOCEAN_TOKEN'] }, { terraform: () => tf });
  return { step, context: (s) => stepContext({ root, env: keyValues(s) }) };
}

/** Each target runs one app, `api`, on one node. A target keeps the release whose digest it runs. */
export function memoryReleases(): ReleaseService {
  const running = new Map<string, { id: string; digest: string }>();
  const digestOf = (input: ReleaseInput): string => input.apps?.api?.digest ?? '';
  return {
    targetApps: async () => [{ name: 'api' }],
    plan: async (name, input) => ({
      plan: {
        target: name,
        driver: 'memory',
        release: { id: input.id ?? '', image: input.apps?.api?.image ?? '', digest: digestOf(input) },
        nodes: [{ node: `${name}-1`, action: running.get(name)?.digest === digestOf(input) ? 'keep' : 'update', from: running.get(name)?.digest ?? null, to: digestOf(input) }],
        notes: [],
      },
    }),
    apply: async (name, input) => {
      running.set(name, { id: input.id ?? '', digest: digestOf(input) });
      return { result: { target: name, release: input.id ?? '', status: 'applied', nodes: [{ node: `${name}-1`, outcome: 'updated' }] } };
    },
    status: async (name) => ({ nodes: [{ node: `${name}-1`, release: running.get(name)?.id ?? null, digest: running.get(name)?.digest ?? null, healthy: true, containers: [] }] }),
    rollback: async (name, to) => {
      running.set(name, { id: to, digest: `sha256:${'0'.repeat(64)}` });
      return { result: { target: name, release: to, status: 'applied', nodes: [{ node: `${name}-1`, outcome: 'updated' }] } };
    },
  };
}

export function releaseWorld(): StepWorld {
  const images = { images: { api: { ref: `ghcr.io/acme/acme-api:in-${'a'.repeat(12)}`, digest: `sha256:${'a'.repeat(64)}`, action: 'build' } } };
  return {
    step: new ReleaseStep({}, { deploy: memoryReleases() }),
    context: () => stepContext({ targets: ['control', 'web'], earlier: [{ name: 'images', kind: 'images', state: 'changed', outputs: images }] }),
  };
}

/** Nodes in memory that a prepare installs and logs in. */
export function memoryNodes(nodes: string[]): PrepareService & { driver: NodePreparer } {
  const ready = new Set<string>();
  const logins = new Map<string, string>();
  const driver: NodePreparer = {
    nodeReady: async (node) => ready.has(node),
    prepareNode: async (node) => {
      ready.add(node);
      return { node, outcome: 'prepared', engine: 'Docker version 27.3.1', compose: '2.29.7' };
    },
    registryLogin: async (node, login, check) => {
      if (safeEqual(logins.get(node) ?? '', login.token)) return 'unchanged';
      if (!check) logins.set(node, login.token);
      return 'login';
    },
  };
  return { driver, nodesOf: async () => ({ driver, nodes }) };
}

export function prepareWorld(): StepWorld {
  return { step: new PrepareStep({}, { targets: memoryNodes(['n1', 'n2']) }), context: (s) => stepContext({ targets: ['web'], env: keyValues(s) }) };
}

/** A project with one host script, run on two in-memory nodes of one target. */
export async function hostScriptWorld(): Promise<StepWorld> {
  const root = await tmpDir();
  await mkdir(join(root, 'host'));
  await writeFile(join(root, 'host', 'setup.sh'), '# setup\n');
  const runner: HostScriptRunner = { runHostScripts: async (node, req) => req.runs.map((r) => `${node}: ran ${r.name}`) };
  const step = new HostScriptStep({ scripts: [{ path: 'host/setup.sh' }] }, { targets: { nodesOf: async () => ({ driver: runner, nodes: ['n1', 'n2'] }) } });
  return { step, context: (s) => stepContext({ root, targets: ['web'], env: keyValues(s) }) };
}

/** Each built-in step of the pipeline, by kind, for the contract suite. */
export const BUILT_IN_STEP_WORLDS: Record<string, () => StepWorld | Promise<StepWorld>> = {
  network: networkWorld,
  infra: infraWorld,
  migrate: migrateWorld,
  prepare: prepareWorld,
  release: releaseWorld,
  command: commandWorld,
  'host-script': hostScriptWorld,
};

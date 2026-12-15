// A project that sets none of the node-set keys: what it writes to its nodes and what its run plans.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/testing';
import { ComposeSshTarget, deployRun, fixedNodes, parseTargets, renderPlan, renderResult, targetSettings } from '../../src/index.mts';
import { CONTRACT_RELEASES, FakeSshClient } from '../../src/testing/index.mts';
import { fakeGit } from './fake-git.mts';
import { pipelineWorld } from './pipeline-world.mts';
import { noSleep } from './worlds.mts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

/** An environment with every built-in step kind and no `targets`, `services`, `check` or other new key. */
export const UNCHANGED_ENVIRONMENTS = `[environments.production]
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

/** What one node of the target got: every command line, in order, and every file it holds. */
export interface NodeTranscript {
  commands: string[];
  files: Record<string, string>;
}

/**
 * Plans and applies release r1 and then r2 of target `production` of `fixtures/project/targets.toml`
 * on fake nodes. It gives the plan and result lines and the transcript of each node by host.
 */
export async function fixtureRollout(): Promise<{ lines: string[]; nodes: Record<string, NodeTranscript> }> {
  const file = parseTargets(await readFile(join(FIXTURES, 'project', 'targets.toml'), 'utf8'));
  const entry = file.targets.production;
  if (entry === undefined) throw new TypeError('fixtures/project/targets.toml has no target production');
  const nodes = fixedNodes(file, entry);
  const ssh = new FakeSshClient(nodes.map((n) => n.host));
  const target = new ComposeSshTarget({ ...targetSettings(file, 'production', nodes), root: '/project', privateKey: 'ssh-key' }, { ssh, sleep: noSleep });
  const lines: string[] = [];
  for (const release of CONTRACT_RELEASES.slice(0, 2)) {
    const plan = await target.plan(release);
    lines.push(...renderPlan(plan, []), ...renderResult(await target.apply(plan)));
  }
  const out: Record<string, NodeTranscript> = {};
  for (const n of nodes) {
    const host = ssh.host(n.host);
    out[n.host] = { commands: [...host.commands], files: Object.fromEntries([...host.files.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) };
  }
  return { lines, nodes: out };
}

/** The plan run of `UNCHANGED_ENVIRONMENTS`: the step lines that it prints and its step records. */
export async function fixturePlan(): Promise<{ out: string[]; steps: unknown[] }> {
  const world = await pipelineWorld({ environments: UNCHANGED_ENVIRONMENTS, project: 'acme', apps: { web: ['api', 'web'] } });
  const out: string[] = [];
  const outcome = await deployRun({
    environment: 'production',
    apply: false,
    allowUnpushed: false,
    breakLock: false,
    keys: { values: world.keys('production'), operatorKeys: Object.keys(world.keys('production')) },
    root: world.root,
    targetsFile: 'deploy/targets.toml',
    steps: world.steps,
    git: fakeGit(),
    clock: fakeClock('2026-11-27T10:12:00Z'),
    hostname: 'laptop',
    out: (l) => out.push(l),
    err: (l) => out.push(l),
  });
  return { out: out.map((l) => l.replaceAll(world.root, '<root>')), steps: outcome.record.steps };
}

// The environments of `deploy/environments.toml` and the keys that each one requires, read
// through the optional peer `@launchwrighthq/deploy`.
import { join } from 'node:path';
import { type App, CONFIG, LaunchwrightError, optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { WorkflowEnvironment } from './deploy-workflow.mts';

const DEPLOY_PEER = '@launchwrighthq/deploy';

interface PeerEnvironment extends WorkflowEnvironment {
  targets: string[];
  steps: Array<{ kind: string; name: string; settings: Record<string, unknown> }>;
}

interface PeerTargets {
  targets: Record<string, { driver: string }>;
}

/** The members of `@launchwrighthq/deploy` that the ci module calls. */
export interface DeployPeer {
  DEPLOY_STEPS: Token<{ forStep(environment: string, name: string, kind: string, settings: Record<string, unknown>): { requires(): string[] } }>;
  ENVIRONMENTS_FILE: string;
  loadEnvironments(path: string): Promise<{ environments: Record<string, PeerEnvironment> }>;
  loadTargets(path: string): Promise<PeerTargets>;
  targetKeys(file: PeerTargets, environment: string, targets: readonly string[]): string[];
  targetsPath(root: string, file?: string): string;
}

export interface DeployFacts {
  /** The environments file, relative to the project root. */
  file: string;
  /** Every environment, in file order. */
  environments: WorkflowEnvironment[];
  /** The keys that the steps and the target drivers of one environment require, sorted. */
  requiredKeys(environment: string): Promise<string[]>;
}

const loadPeer = (): Promise<DeployPeer | undefined> => optionalPeer<DeployPeer>(DEPLOY_PEER, () => import(/* @vite-ignore */ DEPLOY_PEER));

/**
 * The deploy facts of the project in `root`, or null when the deploy module is not installed or
 * the project has no environments file. A file that does not parse throws its `deploy.*` error.
 */
export async function loadDeployFacts(app: App, root: string, load: () => Promise<DeployPeer | undefined> = loadPeer): Promise<DeployFacts | null> {
  const deploy = await load();
  if (deploy === undefined) return null;
  let file: { environments: Record<string, PeerEnvironment> };
  try {
    file = await deploy.loadEnvironments(join(root, deploy.ENVIRONMENTS_FILE));
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'deploy.environments.missing') return null;
    throw err;
  }
  const environments = Object.values(file.environments);
  return {
    file: deploy.ENVIRONMENTS_FILE,
    environments: environments.map((e) => ({
      name: e.name,
      runner: e.runner,
      ...(e.branch !== undefined ? { branch: e.branch } : {}),
      ...(e.steps.some((s) => s.kind === 'network') ? { network: true } : {}),
      ...(e.steps.some((s) => s.kind === 'infra') ? { infra: true } : {}),
    })),
    async requiredKeys(name) {
      const env = environments.find((e) => e.name === name);
      if (env === undefined) throw new LaunchwrightError('ci.deploy.environment', `${deploy.ENVIRONMENTS_FILE} has no environment ${name}`, { context: { environment: name } });
      if (!app.has(deploy.DEPLOY_STEPS)) {
        throw new LaunchwrightError('ci.deploy.module', 'the app has no deploy step manager: enable the deploy module to read the keys of the environments', { context: { environment: name } });
      }
      const steps = env.steps.map((s) => app.get(deploy.DEPLOY_STEPS).forStep(env.name, s.name, s.kind, s.settings));
      const targetsFile = app.get(CONFIG).section<{ file: string }>('deploy').file;
      const targets = env.targets.length === 0 ? [] : deploy.targetKeys(await deploy.loadTargets(deploy.targetsPath(root, targetsFile)), env.name, env.targets);
      return [...new Set([...steps.flatMap((s) => s.requires()), ...targets])].sort();
    },
  };
}

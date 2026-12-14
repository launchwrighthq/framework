// The uptime targets of the deploy config: the health URLs of the `verify` step of each environment.
// `@launchwrighthq/deploy`, an optional peer, reads `deploy/environments.toml` and resolves `extends`.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';
import { readTomlOrNull } from '@launchwrighthq/kernel/fs';
import type { EdgeTarget } from './edge-uptime.mts';

/** The deploy files, relative to `deploy.root`, as the deploy module reads them. */
const ENVIRONMENTS_FILE = 'deploy/environments.toml';
const TARGETS_FILE = 'deploy/targets.toml';

/** A variable specifier, so a consumer `tsc` and a bundle need the peer only when this code runs. */
const DEPLOY_PACKAGE = '@launchwrighthq/deploy';

/** The part of `@launchwrighthq/deploy` that this file calls: each environment after `extends`. */
interface DeployEnvironments {
  loadEnvironments(path: string): Promise<{ environments: Record<string, { targets: string[]; steps: Array<{ kind: string; settings: Record<string, unknown> }> }> }>;
}

type Table = Record<string, unknown>;

function table(v: unknown): Table {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Table) : {};
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s !== '') : [];
}

/** The app of an environment: the `app` (or the first of `apps`) of its first target. Default `api`, as in the deploy module. */
function appOf(targetNames: string[], targets: Table): string {
  const first = targetNames[0];
  const target = first === undefined ? {} : table(targets[first]);
  return strings(target.apps)[0] ?? (typeof target.app === 'string' ? target.app : 'api');
}

async function deployModule(): Promise<DeployEnvironments> {
  const mod = await optionalPeer<DeployEnvironments>(DEPLOY_PACKAGE, () => import(/* @vite-ignore */ DEPLOY_PACKAGE) as Promise<DeployEnvironments>);
  if (mod === undefined) {
    throw new LaunchwrightError('ops.status.deploy.missing', `${ENVIRONMENTS_FILE} exists, but ${DEPLOY_PACKAGE} is not installed; run lw add deploy`, { context: { package: DEPLOY_PACKAGE } });
  }
  return mod;
}

/**
 * One target per health URL of each environment of `deploy/environments.toml`, named
 * `<app>-<env>`, then `<app>-<env>-2` for a second URL. Each target expects 200. An environment
 * with `extends` gives the steps and targets it inherits, as the deploy module runs them. No
 * environments file gives none.
 */
export async function deployHealthTargets(root: string, deployRoot = '.'): Promise<EdgeTarget[]> {
  const base = join(root, deployRoot);
  const file = join(base, ENVIRONMENTS_FILE);
  if (!existsSync(file)) return [];
  const { environments } = await (await deployModule()).loadEnvironments(file);
  const targets = table((await readTomlOrNull(join(base, TARGETS_FILE)))?.targets);
  const out: EdgeTarget[] = [];
  for (const [envName, env] of Object.entries(environments)) {
    const app = appOf(env.targets, targets);
    const urls = env.steps.filter((s) => s.kind === 'verify').flatMap((s) => strings(s.settings.health));
    urls.forEach((url, i) => out.push({ name: i === 0 ? `${app}-${envName}` : `${app}-${envName}-${i + 1}`, url, expect: 200 }));
  }
  return out;
}

/** `config` targets, then each deploy target whose name and URL no config target has. A config target wins. */
export function mergeTargets(config: EdgeTarget[], deploy: EdgeTarget[]): EdgeTarget[] {
  const names = new Set(config.map((t) => t.name));
  const urls = new Set(config.map((t) => t.url));
  return [...config, ...deploy.filter((t) => !names.has(t.name) && !urls.has(t.url))];
}

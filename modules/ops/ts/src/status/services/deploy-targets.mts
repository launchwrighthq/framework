// The uptime targets of the deploy config: the health URLs of the `verify` step of each environment.
import { join } from 'node:path';
import { readTomlOrNull } from '@launchwrighthq/kernel/fs';
import type { EdgeTarget } from './edge-uptime.mts';

/** The deploy files, relative to `deploy.root`, as the deploy module reads them. */
const ENVIRONMENTS_FILE = 'deploy/environments.toml';
const TARGETS_FILE = 'deploy/targets.toml';

type Table = Record<string, unknown>;

function table(v: unknown): Table {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Table) : {};
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s !== '') : [];
}

/** The app of an environment: the `app` (or the first of `apps`) of its first target. Default `api`, as in the deploy module. */
function appOf(env: Table, targets: Table): string {
  const first = strings(env.targets)[0];
  const target = first === undefined ? {} : table(targets[first]);
  return strings(target.apps)[0] ?? (typeof target.app === 'string' ? target.app : 'api');
}

/** The `health` URLs of the `verify` steps of one environment, in order. */
function healthUrls(env: Table): string[] {
  const steps = Array.isArray(env.steps) ? env.steps.map(table) : [];
  return steps.filter((s) => s.kind === 'verify').flatMap((s) => strings(s.health));
}

/**
 * One target per health URL of each environment of `deploy/environments.toml`, named
 * `<app>-<env>`, then `<app>-<env>-2` for a second URL. Each target expects 200. An environment
 * that inherits its steps with `extends` gives only its own steps. No deploy files give none.
 */
export async function deployHealthTargets(root: string, deployRoot = '.'): Promise<EdgeTarget[]> {
  const base = join(root, deployRoot);
  const environments = table((await readTomlOrNull(join(base, ENVIRONMENTS_FILE)))?.environments);
  const targets = table((await readTomlOrNull(join(base, TARGETS_FILE)))?.targets);
  const out: EdgeTarget[] = [];
  for (const [envName, raw] of Object.entries(environments)) {
    const env = table(raw);
    const app = appOf(env, targets);
    healthUrls(env).forEach((url, i) => out.push({ name: i === 0 ? `${app}-${envName}` : `${app}-${envName}-${i + 1}`, url, expect: 200 }));
  }
  return out;
}

/** `config` targets, then each deploy target whose name and URL no config target has. A config target wins. */
export function mergeTargets(config: EdgeTarget[], deploy: EdgeTarget[]): EdgeTarget[] {
  const names = new Set(config.map((t) => t.name));
  const urls = new Set(config.map((t) => t.url));
  return [...config, ...deploy.filter((t) => !names.has(t.name) && !urls.has(t.url))];
}

// `lw deploy run <environment>`: reads the files, checks the commit rule, then runs the engine.
import { join, relative } from 'node:path';
import type { Clock } from '@launchwrighthq/kernel';
import { checkCommit, type GitRunner } from './commit-rule.mts';
import { deployFolder, targetsPath } from './deploy-folder.mts';
import { ENVIRONMENTS_FILE, loadEnvironments, pickEnvironment } from './environments.mts';
import type { LiveSettings } from './live-run.mts';
import type { DeployStepManager } from './managers.mts';
import { type RunKeys, type RunOutcome, runEnvironment, type StepSelection } from './run-engine.mts';
import { type RunCi, runId, type RunStore } from './run-record.mts';
import { targetKeys } from './target-keys.mts';
import { loadTargets } from './targets.mts';

export interface DeployRunOptions {
  environment: string;
  apply: boolean;
  select?: StepSelection;
  rollback?: { to?: string };
  /** `--commit`, else HEAD. */
  commit?: string;
  allowUnpushed: boolean;
  breakLock: boolean;
  /** `--allow-empty-state`: a plan passes the empty-primary guard of a Terraform state. */
  allowEmptyState?: boolean;
  /** The age past which `breakLock` deletes a lock (config `deploy.lockTimeoutMs`). Default `LOCK_TIMEOUT_MS`. */
  lockTimeoutMs?: number;
  /** The run key set, with the names of the keys that the shell replaced. */
  keys: RunKeys & { shellReplaced?: readonly string[] };
  root: string;
  /** `deploy.file`: the targets file, relative to the root. */
  targetsFile: string;
  steps: DeployStepManager;
  git: GitRunner;
  store?: RunStore;
  /** The live write intervals and the runs that the store keeps (config `deploy.runStore`). */
  live?: Partial<LiveSettings>;
  clock: Clock;
  /** The host name of this machine. A CI run records `ci`. */
  hostname: string;
  out(line: string): void;
  err(line: string): void;
}

/**
 * The GitHub Actions run of the run keys: set only when `GITHUB_RUN_ID`, `GITHUB_SERVER_URL` and
 * `GITHUB_REPOSITORY` are all set.
 */
export function ciRun(values: Readonly<Record<string, string>>): RunCi | undefined {
  const { GITHUB_RUN_ID: id, GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository } = values;
  if (!id || !server || !repository) return undefined;
  return { provider: 'github', runId: id, url: `${server.replace(/\/+$/, '')}/${repository}/actions/runs/${id}` };
}

/** Runs one environment. Throws a `deploy.*` error before step 1; a failed step gives code 1. */
export async function deployRun(o: DeployRunOptions): Promise<RunOutcome> {
  for (const key of o.keys.shellReplaced ?? []) o.err(`the shell replaced key ${key}`);
  const file = await loadEnvironments(join(o.root, ENVIRONMENTS_FILE));
  const environment = pickEnvironment(file, o.environment);
  const keysOfTargets = environment.targets.length === 0 ? [] : targetKeys(await loadTargets(targetsPath(o.root, o.targetsFile)), environment.name, environment.targets);
  const releases = relative(o.root, join(deployFolder(o.root, o.targetsFile), 'releases'));
  const commit = await checkCommit({
    git: o.git,
    ...(o.commit !== undefined ? { commit: o.commit } : {}),
    ...(environment.branch !== undefined ? { branch: environment.branch } : {}),
    allowUnpushed: o.allowUnpushed,
    ignore: [releases],
  });
  const ci = o.keys.values.CI === 'true';
  const ciBlock = ciRun(o.keys.values);
  return runEnvironment({
    environment,
    buildStep: (e) => o.steps.forStep(environment.name, e.name, e.kind, e.settings),
    keys: o.keys,
    targetKeys: keysOfTargets,
    apply: o.apply,
    ...(o.select ? { select: o.select } : {}),
    ...(o.rollback ? { rollback: o.rollback } : {}),
    commit: commit.commit,
    allowUnpushed: commit.allowUnpushed,
    host: ci ? 'ci' : o.hostname,
    ci,
    root: o.root,
    runId: runId(o.clock.date()),
    clock: o.clock,
    ...(o.store ? { store: o.store } : {}),
    ...(o.live ? { live: o.live } : {}),
    ...(ciBlock ? { ciRun: ciBlock } : {}),
    breakLock: o.breakLock,
    ...(o.allowEmptyState === true ? { allowEmptyState: true } : {}),
    ...(o.lockTimeoutMs !== undefined ? { lockTimeoutMs: o.lockTimeoutMs } : {}),
    out: o.out,
    err: o.err,
  });
}

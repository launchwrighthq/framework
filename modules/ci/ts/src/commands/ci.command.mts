// `lw ci workflows`, `lw ci run`, `lw ci prune` and `lw ci doctor`: the workflow stubs, the local
// Actions runner, registry retention and the reasons a deploy job cannot start.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { type App, CLOCK, CONFIG, LaunchwrightError, storeApps } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { CiConfig } from '../config.mts';
import { loadDeployFacts } from '../services/deploy-facts.mts';
import { DEPLOY_FILE, deployDrift, deployJobs, renderDeployWorkflow } from '../services/deploy-workflow.mts';
import { ciDoctor, doctorLines } from '../services/doctor.mts';
import { type GhRunner, ghRunner } from '../services/gh.mts';
import { prune } from '../services/retention.mts';
import { CI_REGISTRIES } from '../tokens.mts';
import { parseFlags } from '../services/flags.mts';
import { githubVars, localGithubContext } from '../services/github.mts';
import { runWorkflow, type SecretSource, type VarSource } from '../services/runner.mts';
import { imageApps, runsOn, writeDockerfiles, writeStub, writeStubs } from '../services/stubs.mts';
import { loadWorkflow } from '../services/workflow.mts';

export interface CiCommandOptions {
  /** The project's app, booted with the ci provider. */
  app: App;
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The source of `secrets.*`: the secrets module's store driver when it is installed. */
  secrets?: SecretSource;
  /** The source of `vars.*`. Default: the repository variables through `gh variable list`. */
  vars?: VarSource;
  /** The stub folder. Tests replace it. */
  stubsDir?: string;
  /** The `gh` of `lw ci doctor`. Default: `gh` of the PATH in the project root. */
  gh?: GhRunner;
}

const USAGE = [
  'usage: lw ci workflows [--force | --check]   write gate.yml, release.yml and images.yml for ci.runner, deploy.yml from deploy/environments.toml, and <app path>/Dockerfile of each node and python app',
  '       lw ci run <workflow> [--job <id>] [--event <name>] [--keep]',
  '                                             run a workflow on this machine; <workflow> is a name in ci.workflows or a path',
  '       lw ci prune [--apply] [--registry <driver>]  plan the retention of ci.registry; --apply deletes the stale manifests',
  '       lw ci doctor                              name the missing repository secrets, a billing block and a missing Ubicloud App',
];

function usage(opts: CiCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

interface FileState {
  file: string;
  state: string;
  notes?: string[];
}

/** Writes `deploy.yml` from the environments file. A project without one, or with no branch in it, gets no file. */
async function deployWorkflow(opts: CiCommandOptions, cfg: CiConfig, write: { force: boolean; check: boolean }): Promise<FileState> {
  const file = join(cfg.workflows, DEPLOY_FILE);
  const facts = await loadDeployFacts(opts.app, opts.cwd);
  if (facts === null) return { file, state: 'skip', notes: ['no deploy/environments.toml'] };
  const jobs = deployJobs(facts.environments);
  if (jobs.length === 0) return { file, state: 'skip', notes: [`no environment of ${facts.file} has a branch`] };
  const path = join(opts.cwd, file);
  const state = await writeStub(path, renderDeployWorkflow(jobs, runsOn(cfg), cfg.deployTimeoutMinutes), write);
  if (state !== 'kept' && state !== 'differs') return { file, state };
  return { file, state, notes: deployDrift(jobs, await readFile(path, 'utf8')) };
}

async function workflows(args: string[], opts: CiCommandOptions, cfg: CiConfig): Promise<number> {
  const parsed = parseFlags(args, [], ['force', 'check']);
  if (typeof parsed === 'string') return usage(opts, parsed);
  if (parsed.rest.length > 0) return usage(opts, `unknown argument ${parsed.rest[0]}`);
  const { force, check } = parsed.flags;
  if (force && check) return usage(opts, '--force and --check exclude each other');
  const dir = join(opts.cwd, cfg.workflows);
  const write = { force: force === true, check: check === true, ...(opts.stubsDir ? { stubsDir: opts.stubsDir } : {}) };
  const apps = imageApps(storeApps(opts.app.config));
  let deploy: FileState;
  try {
    deploy = await deployWorkflow(opts, cfg, write);
  } catch (err) {
    if (err instanceof LaunchwrightError && /^(deploy\.environments|ci\.workflows)/.test(err.code)) {
      opts.err(`lw ci workflows: ${err.message}`);
      return 1;
    }
    throw err;
  }
  const workflowStates = (await writeStubs(cfg, { dir, ...write, apps })).map((s) => ({ ...s, file: join(cfg.workflows, s.file) }));
  const states: FileState[] = [deploy, ...workflowStates, ...(await writeDockerfiles(opts.cwd, apps, write))];
  for (const { file, state, notes } of states) {
    const note = state === 'kept' ? '  (changed by the project; --force overwrites it)' : state === 'skip' ? `  (${notes?.join('; ')})` : '';
    opts.out(`${state.padEnd(7)}  ${file}${note}`);
    if (state !== 'skip') for (const line of notes ?? []) opts.out(`         ${line}`);
  }
  if (check) return states.every((s) => s.state === 'same' || s.state === 'skip') ? 0 : 1;
  return 0;
}

/** `lw ci doctor`: the checks of the environments with a branch, the ones that CI deploys. */
async function doctor(args: string[], opts: CiCommandOptions, cfg: CiConfig): Promise<number> {
  if (args.length > 0) return usage(opts, `unknown argument ${args[0]}`);
  try {
    const facts = await loadDeployFacts(opts.app, opts.cwd);
    if (facts === null) {
      opts.err('lw ci doctor: no deploy/environments.toml, or the deploy module is not installed: CI deploys nothing');
      return 1;
    }
    const environments = await Promise.all(facts.environments.filter((e) => e.branch !== undefined).map(async (e) => ({ name: e.name, runner: e.runner, keys: await facts.requiredKeys(e.name) })));
    const findings = await ciDoctor({ environments, workflow: DEPLOY_FILE, gh: opts.gh ?? ghRunner(opts.cwd, cfg) });
    for (const line of doctorLines(findings)) opts.out(line);
    return findings.some((f) => f.state === 'problem') ? 1 : 0;
  } catch (err) {
    if (err instanceof LaunchwrightError && /^(deploy\.|ci\.)/.test(err.code)) {
      opts.err(`lw ci doctor: ${err.message}`);
      return 1;
    }
    throw err;
  }
}

/** A workflow name (`gate`) in `ci.workflows`, or a path to a file. */
async function workflowPath(name: string, opts: CiCommandOptions, cfg: CiConfig): Promise<string> {
  if (/\.ya?ml$/.test(name)) return isAbsolute(name) ? name : join(opts.cwd, name);
  for (const ext of ['.yml', '.yaml']) {
    const path = join(opts.cwd, cfg.workflows, `${name}${ext}`);
    if ((await pathKind(path)) !== 'missing') return path;
  }
  throw new LaunchwrightError('ci.workflow.read', `no workflow ${name} in ${cfg.workflows}; run lw ci workflows first`, { context: { name } });
}

async function run(args: string[], opts: CiCommandOptions, cfg: CiConfig): Promise<number> {
  const parsed = parseFlags(args, ['job', 'event', 'base-ref'], ['keep']);
  if (typeof parsed === 'string') return usage(opts, parsed);
  const [name, ...extra] = parsed.rest;
  if (!name || extra.length > 0) return usage(opts, name ? `unknown argument ${extra[0]}` : 'name a workflow');
  const { job, event, keep } = parsed.flags;
  const baseRef = parsed.flags['base-ref'];
  try {
    const wf = await loadWorkflow(await workflowPath(name, opts, cfg));
    const clock = opts.app.get(CLOCK);
    const github = await localGithubContext(opts.cwd, {
      clock,
      limits: cfg,
      ...(typeof event === 'string' ? { event } : {}),
      ...(typeof baseRef === 'string' ? { baseRef } : {}),
    });
    const report = await runWorkflow(wf, {
      projectRoot: opts.cwd,
      github,
      ...(typeof job === 'string' ? { job } : {}),
      ...(opts.secrets ? { secrets: opts.secrets } : {}),
      vars: opts.vars ?? githubVars(opts.cwd, undefined, cfg),
      keep: keep === true,
      log: opts.out,
      clock,
      limits: cfg,
    });
    return report.ok ? 0 : 1;
  } catch (err) {
    if (err instanceof LaunchwrightError && /^ci\.(run|workflow|expr)/.test(err.code)) {
      opts.err(`lw ci run: ${err.message}`);
      return 1;
    }
    throw err;
  }
}

/** `lw ci prune [--apply] [--registry <driver>]`: the retention plan of `ci.registry`, applied with `--apply`. */
async function pruneRegistry(args: string[], opts: CiCommandOptions, cfg: CiConfig): Promise<number> {
  const parsed = parseFlags(args, ['registry'], ['apply']);
  if (typeof parsed === 'string') return usage(opts, parsed);
  if (parsed.rest.length > 0) return usage(opts, `unknown argument ${parsed.rest[0]}`);
  const name = typeof parsed.flags.registry === 'string' ? parsed.flags.registry : undefined;
  try {
    await prune(opts.app.get(CI_REGISTRIES).driver(name), {
      repositories: cfg.registry.repositories,
      days: cfg.registry.days,
      keepNewest: cfg.registry.keepNewest,
      buildTag: new RegExp(cfg.registry.buildTag),
      now: opts.app.get(CLOCK).now(),
      apply: parsed.flags.apply === true,
      out: opts.out,
    });
    return 0;
  } catch (err) {
    if (err instanceof LaunchwrightError && /^(ci\.registry|kernel\.driver)/.test(err.code)) {
      opts.err(`lw ci prune: ${err.message}`);
      return 1;
    }
    throw err;
  }
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const ciCommand = {
  name: 'ci',
  summary: 'Write the workflow stubs, run a workflow on this machine, prune a container registry and name why a deploy job cannot start',
  app: 'boot' as const,
  needs: [{ need: 'installedModules', as: 'modules' }],
  /** The doctor builds the steps of each environment, so the deploy module joins the app. */
  subcommands: { doctor: { optionalModules: ['deploy'] } },
  async run(args: string[], opts: CiCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    const cfg = opts.app.get(CONFIG).section<CiConfig>('ci');
    if (subcommand === 'workflows') return workflows(rest, opts, cfg);
    if (subcommand === 'run') return run(rest, opts, cfg);
    if (subcommand === 'prune') return pruneRegistry(rest, opts, cfg);
    if (subcommand === 'doctor') return doctor(rest, opts, cfg);
    return usage(opts);
  },
};

export default ciCommand;

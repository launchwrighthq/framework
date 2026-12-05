// `deploy.yml`: a gate job, then one job per environment with a branch, each of which runs
// `lw deploy run <environment> --apply`. The YAML holds no key list and no deploy logic.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'yaml';
import { RUNNER_LABELS } from './stubs.mts';

/** The file name of the deploy workflow in `ci.workflows`. */
export const DEPLOY_FILE = 'deploy.yml';

/** A deploy job ends after this many minutes, also when it waits for a runner that never comes. */
export const DEPLOY_TIMEOUT_MINUTES = 60;

/** One job of `deploy.yml`. */
export interface DeployJob {
  environment: string;
  branch: string;
  /** The `runs-on` label. */
  runsOn: string;
  /** The environment has a `network` step, so the job installs tailscale first. */
  tailnet: boolean;
  /** The environment has an `infra` step, so the job installs terraform first. */
  terraform: boolean;
}

/** An environment of `deploy/environments.toml` as the workflow reads it. */
export interface WorkflowEnvironment {
  name: string;
  branch?: string;
  /** `github` or a `ubicloud-*` label. */
  runner: string;
  /** The environment has a step of kind `network`. */
  network?: boolean;
  /** The environment has a step of kind `infra`. */
  infra?: boolean;
}

const JOB_ID = /^[a-z][a-z0-9-]*$/;
const BRANCH = /^[A-Za-z0-9._/-]+$/;

/** The `runs-on` label of an environment runner: `github` gives `ubuntu-24.04`, a `ubicloud-*` label stays as it is. */
export function runnerLabel(runner: string): string {
  return runner === 'github' ? RUNNER_LABELS.github : runner;
}

function workflowError(message: string, environment: string): LaunchwrightError {
  return new LaunchwrightError('ci.workflows.deploy', `deploy/environments.toml: ${message}`, { context: { environment } });
}

/** The jobs of the environments that have a branch, in file order. Throws `ci.workflows.deploy`. */
export function deployJobs(environments: readonly WorkflowEnvironment[]): DeployJob[] {
  const jobs: DeployJob[] = [];
  const byBranch = new Map<string, string>();
  for (const env of environments) {
    if (env.branch === undefined) continue;
    if (!JOB_ID.test(env.name) || env.name === 'gate') throw workflowError(`environment ${env.name} cannot be a job id of deploy.yml: use a name that starts with a letter and is not gate`, env.name);
    if (!BRANCH.test(env.branch)) throw workflowError(`branch ${env.branch} of environment ${env.name} holds a character other than letters, digits, ".", "_", "/" and "-"`, env.name);
    const other = byBranch.get(env.branch);
    if (other !== undefined) throw workflowError(`environments ${other} and ${env.name} both have branch ${env.branch}, so one push would deploy both`, env.name);
    byBranch.set(env.branch, env.name);
    jobs.push({ environment: env.name, branch: env.branch, runsOn: runnerLabel(env.runner), tailnet: env.network === true, terraform: env.infra === true });
  }
  return jobs;
}

/** The condition of a job: a push to its branch, or a dispatch that chose its environment. */
function jobIf(job: DeployJob): string {
  return `(github.event_name == 'push' && github.ref_name == '${job.branch}') || (github.event_name == 'workflow_dispatch' && inputs.environment == '${job.environment}')`;
}

/** The toolchain setup of every job: the same as the `gate.yml` stub. */
const SETUP = [
  '      - uses: actions/checkout@v4',
  '        with:',
  '          fetch-depth: 0',
  '      - uses: actions/setup-node@v4',
  '        with:',
  '          node-version: 22',
  '          cache: npm',
  '      - name: install',
  '        run: npm ci',
  '      - uses: astral-sh/setup-uv@v6',
  '      - name: install python',
  '        run: if [ -f uv.lock ]; then uv sync --all-packages --frozen; fi',
];

/**
 * A fresh runner has no tailscale. The script starts tailscaled, and the operator setting lets the
 * runner user run `tailscale up` and `tailscale logout` without sudo.
 */
const TAILSCALE = [
  '      - name: install tailscale',
  '        run: |',
  '          curl -fsSL https://tailscale.com/install.sh | sh',
  '          sudo tailscale set --operator="$USER"',
];

/** The terraform of a deploy job. A local run of the workflow checks that the machine has this version. */
export const DEPLOY_TERRAFORM_VERSION = '1.15.8';

/** A fresh runner image has no terraform. The wrapper is off, so `terraform output -json` prints plain JSON. */
const TERRAFORM = [
  '      - uses: hashicorp/setup-terraform@v3',
  '        with:',
  `          terraform_version: ${DEPLOY_TERRAFORM_VERSION}`,
  '          terraform_wrapper: false',
];

/** The file that holds the JSON record of the run, uploaded as a workflow artifact. */
export const DEPLOY_RECORD_FILE = 'deploy-record.json';
/** Days that GitHub keeps the record artifact. The run log of the environment holds the record too. */
export const DEPLOY_RECORD_RETENTION_DAYS = 14;

const YAML_WORDS = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'null', 'y', 'n']);

/** A flow-list item: plain when YAML reads it as that string, else in single quotes. */
function item(text: string): string {
  return /^[A-Za-z_][A-Za-z0-9._/-]*$/.test(text) && !YAML_WORDS.has(text.toLowerCase()) ? text : `'${text}'`;
}

function runsOnValue(labels: readonly string[]): string {
  return labels.length === 1 ? (labels[0] as string) : `[${labels.join(', ')}]`;
}

function jobLines(job: DeployJob): string[] {
  return [
    '',
    `  ${job.environment}:`,
    '    needs: gate',
    `    if: ${jobIf(job)}`,
    `    runs-on: ${job.runsOn}`,
    `    timeout-minutes: ${DEPLOY_TIMEOUT_MINUTES}`,
    '    concurrency:',
    `      group: deploy-${job.environment}`,
    '      cancel-in-progress: false',
    '    env:',
    '      LW_CI_SECRETS: ${{ toJSON(secrets) }}',
    '    steps:',
    ...SETUP,
    ...(job.tailnet ? TAILSCALE : []),
    ...(job.terraform ? TERRAFORM : []),
    '      - name: lw deploy run',
    `        run: npx lw deploy run ${job.environment} --apply --json > ${DEPLOY_RECORD_FILE}`,
    '      - name: upload the run record',
    '        if: always()',
    '        continue-on-error: true',
    '        uses: actions/upload-artifact@v4',
    '        with:',
    `          name: deploy-record-${job.environment}`,
    `          path: ${DEPLOY_RECORD_FILE}`,
    '          if-no-files-found: warn',
    `          retention-days: ${DEPLOY_RECORD_RETENTION_DAYS}`,
  ];
}

const HEADER = [
  '# Written by `lw ci workflows` from deploy/environments.toml: one job per environment with a branch.',
  '# A push to the branch of an environment deploys it, after the gate job. A dispatch deploys the',
  '# environment that it names. Each job runs `lw deploy run <environment> --apply`, which holds every',
  '# deploy step, and passes every repository secret as JSON in LW_CI_SECRETS. GitHub masks each value.',
  '# The step lines go to the log, and the JSON record of the run is uploaded as an artifact.',
  '# Run `lw ci workflows --force` after a change to deploy/environments.toml. `lw ci doctor` names the',
  '# reason when a job does not start.',
];

/** The text of `deploy.yml` for `jobs`. The gate job runs on `gateLabels`. */
export function renderDeployWorkflow(jobs: readonly DeployJob[], gateLabels: readonly string[]): string {
  const names = jobs.map((j) => j.environment);
  const runName = [...jobs.map((j) => `(github.ref_name == '${j.branch}' && '${j.environment}')`), 'github.ref_name'].join(' || ');
  const lines = [
    ...HEADER,
    'name: deploy',
    `run-name: deploy \${{ inputs.environment || ${runName} }}`,
    '',
    'on:',
    '  push:',
    `    branches: [${jobs.map((j) => item(j.branch)).join(', ')}]`,
    '  workflow_dispatch:',
    '    inputs:',
    '      environment:',
    '        description: The environment of deploy/environments.toml',
    '        type: choice',
    '        required: true',
    `        options: [${names.map(item).join(', ')}]`,
    '',
    'permissions:',
    '  contents: write',
    '  packages: write',
    '  id-token: write',
    '',
    'jobs:',
    '  gate:',
    `    runs-on: ${runsOnValue(gateLabels)}`,
    '    timeout-minutes: 45',
    '    steps:',
    ...SETUP,
    '      - name: verify',
    '        run: npx lw verify --all',
    ...jobs.flatMap(jobLines),
  ];
  return `${lines.join('\n')}\n`;
}

interface ParsedJob {
  if?: unknown;
  'runs-on'?: unknown;
  steps?: Array<{ run?: unknown }>;
}

/** The deploy jobs of a `deploy.yml` text: each job with a `lw deploy run <environment> --apply` step. */
export function deployJobsOf(text: string): Array<{ environment: string; branch?: string; runsOn: string }> {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (cause) {
    throw new LaunchwrightError('ci.workflows.deploy', `${DEPLOY_FILE} is not valid YAML`, { cause });
  }
  const jobs = (doc as { jobs?: Record<string, ParsedJob> } | null)?.jobs ?? {};
  const out: Array<{ environment: string; branch?: string; runsOn: string }> = [];
  for (const job of Object.values(jobs)) {
    const run = (job.steps ?? []).map((s) => (typeof s.run === 'string' ? /lw deploy run (\S+) --apply/.exec(s.run) : null)).find((m) => m !== null);
    if (!run) continue;
    const branch = typeof job.if === 'string' ? /github\.ref_name == '([^']*)'/.exec(job.if)?.[1] : undefined;
    out.push({ environment: run[1] as string, ...(branch !== undefined ? { branch } : {}), runsOn: JSON.stringify(job['runs-on']).replaceAll('"', '') });
  }
  return out;
}

/** How the jobs of a `deploy.yml` text differ from `want`, one line per difference. */
export function deployDrift(want: readonly DeployJob[], text: string): string[] {
  const have = deployJobsOf(text);
  const lines: string[] = [];
  for (const job of want) {
    const found = have.find((h) => h.environment === job.environment);
    if (!found) lines.push(`no job deploys ${job.environment}`);
    else {
      if (found.branch !== job.branch) lines.push(`job ${job.environment} runs on a push to ${found.branch ?? 'no branch'}, the environments file gives ${job.branch}`);
      if (found.runsOn !== job.runsOn) lines.push(`job ${job.environment} runs on ${found.runsOn}, the environments file gives ${job.runsOn}`);
    }
  }
  for (const h of have) if (!want.some((j) => j.environment === h.environment)) lines.push(`a job deploys ${h.environment}, which has no branch in the environments file`);
  return lines;
}

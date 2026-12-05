// `lw ci doctor`: the reasons a deploy job cannot start. It reads names and states through gh,
// never a secret value.
import { ghJson, ghReason, type GhRunner } from './gh.mts';

/** An environment that CI deploys, with the keys that it requires. */
export interface DoctorEnvironment {
  name: string;
  runner: string;
  keys: readonly string[];
}

export interface DoctorInput {
  environments: readonly DoctorEnvironment[];
  /** The workflow file name whose last runs the doctor reads. */
  workflow: string;
  gh: GhRunner;
  /** The number of last runs to read. */
  runs?: number;
}

/** `ok`, a `problem` that stops a deploy, or `unknown` when the doctor cannot check. */
export type FindingState = 'ok' | 'problem' | 'unknown';

export interface Finding {
  check: 'secrets' | 'billing' | 'ubicloud';
  state: FindingState;
  lines: string[];
}

/** The text of the annotation of a job that GitHub did not start for an unpaid bill. */
export const BILLING_BLOCK = 'recent account payments have failed';

/** The conclusions of a run that GitHub refused to start. */
const FAILED = new Set(['failure', 'startup_failure']);

/** The app slug of the Ubicloud GitHub App. */
export const UBICLOUD_APP = 'ubicloud';

/** The environment suffix of a key: `staging` gives `_STAGING`. */
function suffixOf(environment: string): string {
  return `_${environment.toUpperCase().replaceAll('-', '_')}`;
}

async function secretNames(gh: GhRunner): Promise<Set<string> | string> {
  const args = ['secret', 'list', '--json', 'name'];
  const r = await gh(args);
  if (r.code !== 0) return ghReason(r);
  const rows = ghJson(args, r);
  return new Set((Array.isArray(rows) ? rows : []).flatMap((row: { name?: unknown }) => (typeof row.name === 'string' ? [row.name] : [])));
}

/** Each key that an environment requires and the repository secrets lack, as `<KEY>` or `<KEY>_<ENVIRONMENT>`. */
export async function checkSecrets(input: DoctorInput): Promise<Finding> {
  const names = await secretNames(input.gh);
  if (typeof names === 'string') return { check: 'secrets', state: 'problem', lines: [`cannot list the repository secrets: ${names}`] };
  const lines: string[] = [];
  for (const env of input.environments) {
    const missing = env.keys.filter((k) => !names.has(k) && !names.has(`${k}${suffixOf(env.name)}`));
    if (missing.length > 0) lines.push(`${env.name} needs the repository secrets ${missing.join(', ')}. lw env push --store github --env ci sends them.`);
  }
  if (lines.length > 0) return { check: 'secrets', state: 'problem', lines };
  const covered = input.environments.map((e) => e.name).join(', ') || 'no environment with a branch';
  return { check: 'secrets', state: 'ok', lines: [`the repository secrets hold every key of ${covered}`] };
}

async function annotations(gh: GhRunner, runId: number): Promise<string[]> {
  const viewArgs = ['run', 'view', String(runId), '--json', 'jobs'];
  const view = await gh(viewArgs);
  if (view.code !== 0) return [];
  const jobs = (ghJson(viewArgs, view) as { jobs?: Array<{ databaseId?: unknown }> } | null)?.jobs ?? [];
  const out: string[] = [];
  for (const job of jobs) {
    if (typeof job.databaseId !== 'number') continue;
    const args = ['api', `repos/{owner}/{repo}/check-runs/${job.databaseId}/annotations`];
    const r = await gh(args);
    if (r.code !== 0) continue;
    const rows = ghJson(args, r);
    for (const a of Array.isArray(rows) ? (rows as Array<{ message?: unknown }>) : []) if (typeof a.message === 'string') out.push(a.message);
  }
  return out;
}

/** A billing block in the last failed runs of the workflow: GitHub refuses every runner until the bill is paid. */
export async function checkBilling(input: DoctorInput): Promise<Finding> {
  const args = ['run', 'list', '--workflow', input.workflow, '--limit', String(input.runs ?? 5), '--json', 'databaseId,conclusion,displayTitle'];
  const r = await input.gh(args);
  if (r.code !== 0) return { check: 'billing', state: 'unknown', lines: [`cannot read the runs of ${input.workflow}: ${ghReason(r)}`] };
  const runs = ghJson(args, r);
  const failed = (Array.isArray(runs) ? (runs as Array<{ databaseId?: unknown; conclusion?: unknown; displayTitle?: unknown }>) : []).filter((run) => typeof run.databaseId === 'number' && FAILED.has(String(run.conclusion)));
  for (const run of failed) {
    const messages = await annotations(input.gh, run.databaseId as number);
    if (!messages.some((m) => m.toLowerCase().includes(BILLING_BLOCK))) continue;
    return {
      check: 'billing',
      state: 'problem',
      lines: [
        `run ${String(run.databaseId)} (${String(run.displayTitle ?? input.workflow)}) did not start: ${BILLING_BLOCK}.`,
        'GitHub starts no job of the account until the bill is paid, on any runner.',
        'Until the bill is paid, deploy from a laptop with the same command:',
        ...(input.environments.length > 0 ? input.environments.map((e) => `  lw deploy run ${e.name} --apply`) : ['  lw deploy run <environment> --apply']),
      ],
    };
  }
  return { check: 'billing', state: 'ok', lines: [`no billing block in the last ${String(input.runs ?? 5)} runs of ${input.workflow}`] };
}

/** The Ubicloud GitHub App on the organization of the repository, for the environments with a `ubicloud-*` runner. */
export async function checkUbicloud(input: DoctorInput): Promise<Finding | null> {
  const users = input.environments.filter((e) => e.runner.startsWith('ubicloud-')).map((e) => e.name);
  if (users.length === 0) return null;
  const repoArgs = ['repo', 'view', '--json', 'owner,isInOrganization'];
  const repo = await input.gh(repoArgs);
  if (repo.code !== 0) return { check: 'ubicloud', state: 'unknown', lines: [`cannot check the Ubicloud GitHub App: cannot read the repository: ${ghReason(repo)}`] };
  const facts = ghJson(repoArgs, repo) as { owner?: { login?: unknown }; isInOrganization?: unknown } | null;
  const org = typeof facts?.owner?.login === 'string' ? facts.owner.login : '';
  if (facts?.isInOrganization !== true || org === '') {
    return { check: 'ubicloud', state: 'unknown', lines: [`cannot check the Ubicloud GitHub App: the repository owner ${org || '(unknown)'} is no organization`] };
  }
  const args = ['api', `orgs/${org}/installations?per_page=100`];
  const r = await input.gh(args);
  if (r.code !== 0) return { check: 'ubicloud', state: 'unknown', lines: [`cannot check the Ubicloud GitHub App: the token cannot list the installations of ${org}: ${ghReason(r)}`] };
  const installs = (ghJson(args, r) as { installations?: Array<{ app_slug?: unknown }> } | null)?.installations ?? [];
  if (installs.some((i) => i.app_slug === UBICLOUD_APP)) return { check: 'ubicloud', state: 'ok', lines: [`the Ubicloud GitHub App is installed on ${org}`] };
  return {
    check: 'ubicloud',
    state: 'problem',
    lines: [`the Ubicloud GitHub App is not installed on ${org}, so the jobs of ${users.join(', ')} wait for a runner until timeout-minutes ends them. Install it from https://github.com/apps/ubicloud.`],
  };
}

/** Every check in order: secrets, billing, then the Ubicloud App when an environment needs it. */
export async function ciDoctor(input: DoctorInput): Promise<Finding[]> {
  const secrets = await checkSecrets(input);
  const billing = await checkBilling(input);
  const ubicloud = await checkUbicloud(input);
  return [secrets, billing, ...(ubicloud ? [ubicloud] : [])];
}

/** The output lines of the findings: `<state> <check> <text>`, then the continuation lines. */
export function doctorLines(findings: readonly Finding[]): string[] {
  return findings.flatMap((f) => f.lines.map((line, i) => (i === 0 ? `${f.state.padEnd(7)}  ${f.check.padEnd(8)}  ${line}` : `${' '.repeat(19)}${line}`)));
}

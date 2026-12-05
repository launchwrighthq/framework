import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { auditWorkflow, ciConfig, DEPLOY_RECORD_FILE, DEPLOY_TERRAFORM_VERSION, DEPLOY_TIMEOUT_MINUTES, deployDrift, deployJobs, parseWorkflow, renderDeployWorkflow, SHIMS, type WorkflowEnvironment } from '../../../src/index.mts';

type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type Job = { needs?: string; if?: string; 'runs-on': unknown; 'timeout-minutes': number; concurrency?: unknown; env?: Record<string, string>; steps: Step[] };
type Deploy = {
  'run-name': string;
  on: { push: { branches: string[] }; workflow_dispatch: { inputs: { environment: { type: string; options: string[] } } } };
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
};

const ENVIRONMENTS: WorkflowEnvironment[] = [
  { name: 'production', branch: 'main', runner: 'ubicloud-standard-4', infra: true },
  { name: 'staging', branch: 'staging', runner: 'github', network: true },
  { name: 'preview', runner: 'github' },
];

function render(environments = ENVIRONMENTS, gate: string[] = ['ubuntu-24.04']): Deploy {
  return parse(renderDeployWorkflow(deployJobs(environments), gate)) as Deploy;
}

describe('deployJobs', () => {
  it('gives one job per environment with a branch, with the runs-on of its runner', () => {
    expect(deployJobs(ENVIRONMENTS)).toEqual([
      { environment: 'production', branch: 'main', runsOn: 'ubicloud-standard-4', tailnet: false, terraform: true },
      { environment: 'staging', branch: 'staging', runsOn: 'ubuntu-24.04', tailnet: true, terraform: false },
    ]);
  });

  it('refuses two environments on one branch, because one push would deploy both', () => {
    expect(() => deployJobs([...ENVIRONMENTS, { name: 'canary', branch: 'main', runner: 'github' }])).toThrow('environments production and canary both have branch main, so one push would deploy both');
  });

  it('refuses an environment named gate, the job id of the gate', () => {
    expect(() => deployJobs([{ name: 'gate', branch: 'main', runner: 'github' }])).toThrow(/environment gate cannot be a job id of deploy.yml/);
  });
});

describe('renderDeployWorkflow', () => {
  it('triggers on a push to each branch and on a dispatch that chooses an environment', () => {
    const doc = render();
    expect(doc.on.push.branches).toEqual(['main', 'staging']);
    expect(doc.on.workflow_dispatch.inputs.environment).toMatchObject({ type: 'choice', options: ['production', 'staging'] });
    expect(doc.permissions).toEqual({ contents: 'write', packages: 'write', 'id-token': 'write' });
    expect(Object.keys(doc.jobs)).toEqual(['gate', 'production', 'staging']);
  });

  it('runs lw deploy run with --apply after the gate, with every secret as JSON', () => {
    const job = render().jobs.production;
    expect(job).toMatchObject({
      needs: 'gate',
      'runs-on': 'ubicloud-standard-4',
      'timeout-minutes': DEPLOY_TIMEOUT_MINUTES,
      concurrency: { group: 'deploy-production', 'cancel-in-progress': false },
      env: { LW_CI_SECRETS: '${{ toJSON(secrets) }}' },
    });
    expect(job?.if).toBe("(github.event_name == 'push' && github.ref_name == 'main') || (github.event_name == 'workflow_dispatch' && inputs.environment == 'production')");
    expect(job?.steps.find((s) => s.name === 'lw deploy run')?.run).toBe(`npx lw deploy run production --apply --json > ${DEPLOY_RECORD_FILE}`);
    expect(job?.steps.map((s) => s.uses ?? s.name)).toEqual(['actions/checkout@v4', 'actions/setup-node@v4', 'install', 'astral-sh/setup-uv@v6', 'install python', 'hashicorp/setup-terraform@v3', 'lw deploy run', 'actions/upload-artifact@v4']);
  });

  it('takes the timeout-minutes of each deploy job from config key ci.deployTimeoutMinutes', () => {
    const { deployTimeoutMinutes } = ciConfig.parse({ deployTimeoutMinutes: 90 });
    const doc = parse(renderDeployWorkflow(deployJobs(ENVIRONMENTS), ['ubuntu-24.04'], deployTimeoutMinutes)) as Deploy;
    expect([doc.jobs.production?.['timeout-minutes'], doc.jobs.staging?.['timeout-minutes']]).toEqual([90, 90]);
  });

  it('uploads the JSON record of the run as an artifact, also after a failed run', () => {
    const upload = render().jobs.production?.steps.at(-1);
    expect(upload).toMatchObject({ if: 'always()', uses: 'actions/upload-artifact@v4', with: { name: 'deploy-record-production', path: DEPLOY_RECORD_FILE } });
  });

  it('keeps the result of the deploy job when the upload of the record fails, and keeps the record 14 days', () => {
    const upload = render().jobs.production?.steps.at(-1);
    expect(upload).toMatchObject({ 'continue-on-error': true, with: { 'retention-days': 14 } });
  });

  it('installs tailscale before the run only in a job whose environment has a network step', () => {
    const names = (env: string): Array<string | undefined> => (render().jobs[env]?.steps ?? []).map((s) => s.name);
    expect(names('staging').indexOf('install tailscale')).toBe(names('staging').indexOf('lw deploy run') - 1);
    expect(render().jobs.staging?.steps.find((s) => s.name === 'install tailscale')?.run).toContain('sudo tailscale set --operator="$USER"');
    expect(names('production')).not.toContain('install tailscale');
  });

  it('installs terraform without its wrapper only in a job whose environment has an infra step', () => {
    const uses = (env: string): Array<string | undefined> => (render().jobs[env]?.steps ?? []).map((s) => s.uses);
    expect(render().jobs.production?.steps.find((s) => s.uses === 'hashicorp/setup-terraform@v3')?.with).toEqual({ terraform_version: DEPLOY_TERRAFORM_VERSION, terraform_wrapper: false });
    expect(uses('staging')).not.toContain('hashicorp/setup-terraform@v3');
  });

  it('gives a github runner the label ubuntu-24.04 and the gate the labels of ci.runner', () => {
    const doc = render(ENVIRONMENTS, ['self-hosted', 'linux']);
    expect(doc.jobs.staging?.['runs-on']).toBe('ubuntu-24.04');
    expect(doc.jobs.gate?.['runs-on']).toEqual(['self-hosted', 'linux']);
    expect(doc.jobs.gate?.steps.at(-1)?.run).toBe('npx lw verify --all');
  });

  it('names a pushed run after the environment of its branch', () => {
    expect(render()['run-name']).toBe("deploy ${{ inputs.environment || (github.ref_name == 'main' && 'production') || (github.ref_name == 'staging' && 'staging') || github.ref_name }}");
  });

  it('quotes a branch that YAML reads as no string', () => {
    expect(render([{ name: 'legacy', branch: '1.0', runner: 'github' }]).on.push.branches).toEqual(['1.0']);
  });

  it('passes the local runner audit, so lw ci run deploy runs it', () => {
    const text = renderDeployWorkflow(deployJobs(ENVIRONMENTS), ['ubuntu-24.04']);
    expect(auditWorkflow(parseWorkflow(text, 'deploy.yml'), new Set(Object.keys(SHIMS)))).toEqual([]);
  });
});

describe('deployDrift', () => {
  it('names each job that differs from the environments file', () => {
    const before = renderDeployWorkflow(deployJobs(ENVIRONMENTS.slice(0, 2)), ['ubuntu-24.04']);
    const after = deployJobs([
      { name: 'production', branch: 'release', runner: 'github' },
      { name: 'qa', branch: 'qa', runner: 'github' },
    ]);
    expect(deployDrift(after, before)).toEqual([
      'job production runs on a push to main, the environments file gives release',
      'job production runs on ubicloud-standard-4, the environments file gives ubuntu-24.04',
      'no job deploys qa',
      'a job deploys staging, which has no branch in the environments file',
    ]);
  });

  it('finds no drift in the text that it renders', () => {
    const jobs = deployJobs(ENVIRONMENTS);
    expect(deployDrift(jobs, renderDeployWorkflow(jobs, ['ubuntu-24.04']))).toEqual([]);
  });
});

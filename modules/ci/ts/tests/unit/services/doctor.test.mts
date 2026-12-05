import { describe, expect, it } from 'vitest';
import { BILLING_BLOCK, ciDoctor, type DoctorEnvironment, doctorLines, type GhResult, type GhRunner } from '../../../src/index.mts';

const SECRET_VALUE = 'ghp_fake_value_never_printed';

/** A fake gh: each call is a key of `answers` (the arguments joined by spaces). An unknown call exits 1. */
function fakeGh(answers: Record<string, unknown>): { gh: GhRunner; calls: string[] } {
  const calls: string[] = [];
  const gh: GhRunner = async (args) => {
    const key = args.join(' ');
    calls.push(key);
    if (!Object.hasOwn(answers, key)) return { code: 1, stdout: '', stderr: `gh fake: no answer for ${key}` };
    const answer = answers[key];
    if (typeof answer === 'object' && answer !== null && 'code' in answer) return answer as GhResult;
    return { code: 0, stdout: JSON.stringify(answer), stderr: '' };
  };
  return { gh, calls };
}

const SECRETS = 'secret list --json name';
const RUNS = 'run list --workflow deploy.yml --limit 5 --json databaseId,conclusion,displayTitle';
const REPO = 'repo view --json owner,isInOrganization';
const INSTALLS = 'api orgs/acme/installations?per_page=100';

const PRODUCTION: DoctorEnvironment = { name: 'production', runner: 'ubicloud-standard-4', keys: ['DATABASE_URL', 'GHCR_TOKEN', 'TAILSCALE_AUTHKEY'] };
const STAGING: DoctorEnvironment = { name: 'staging', runner: 'github', keys: ['DATABASE_URL', 'GHCR_TOKEN'] };

function healthy(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    [SECRETS]: [{ name: 'DATABASE_URL' }, { name: 'GHCR_TOKEN' }, { name: 'TAILSCALE_AUTHKEY' }],
    [RUNS]: [{ databaseId: 11, conclusion: 'success', displayTitle: 'deploy production' }],
    [REPO]: { owner: { login: 'acme' }, isInOrganization: true },
    [INSTALLS]: { total_count: 1, installations: [{ app_slug: 'ubicloud' }] },
    ...extra,
  };
}

describe('ciDoctor', () => {
  it('reports every check ok for a repository that can deploy', async () => {
    const { gh } = fakeGh(healthy());
    const findings = await ciDoctor({ environments: [PRODUCTION, STAGING], workflow: 'deploy.yml', gh });
    expect(findings.map((f) => [f.check, f.state])).toEqual([
      ['secrets', 'ok'],
      ['billing', 'ok'],
      ['ubicloud', 'ok'],
    ]);
  });

  it('names each missing secret per environment and accepts a KEY_ENVIRONMENT secret', async () => {
    const { gh } = fakeGh(healthy({ [SECRETS]: [{ name: 'GHCR_TOKEN' }, { name: 'DATABASE_URL_STAGING' }] }));
    const [secrets] = await ciDoctor({ environments: [PRODUCTION, STAGING], workflow: 'deploy.yml', gh });
    expect(secrets).toEqual({
      check: 'secrets',
      state: 'problem',
      lines: ['production needs the repository secrets DATABASE_URL, TAILSCALE_AUTHKEY. lw env push --store github --env ci sends them.'],
    });
  });

  it('names a billing block and the laptop command of each environment', async () => {
    const message = `The job was not started because ${BILLING_BLOCK} or your spending limit needs to be increased.`;
    const { gh } = fakeGh(
      healthy({
        [RUNS]: [{ databaseId: 42, conclusion: 'failure', displayTitle: 'deploy production' }],
        'run view 42 --json jobs': { jobs: [{ databaseId: 7001, name: 'production' }] },
        'api repos/{owner}/{repo}/check-runs/7001/annotations': [{ message, annotation_level: 'failure' }],
      }),
    );
    const billing = (await ciDoctor({ environments: [PRODUCTION, STAGING], workflow: 'deploy.yml', gh }))[1];
    expect(billing).toEqual({
      check: 'billing',
      state: 'problem',
      lines: [
        `run 42 (deploy production) did not start: ${BILLING_BLOCK}.`,
        'GitHub starts no job of the account until the bill is paid, on any runner.',
        'Until the bill is paid, deploy from a laptop with the same command:',
        '  lw deploy run production --apply',
        '  lw deploy run staging --apply',
      ],
    });
  });

  it('reports a failed run without the billing annotation as no billing block', async () => {
    const { gh } = fakeGh(
      healthy({
        [RUNS]: [{ databaseId: 43, conclusion: 'failure', displayTitle: 'deploy production' }],
        'run view 43 --json jobs': { jobs: [{ databaseId: 7002 }] },
        'api repos/{owner}/{repo}/check-runs/7002/annotations': [{ message: 'Process completed with exit code 1.' }],
      }),
    );
    expect((await ciDoctor({ environments: [STAGING], workflow: 'deploy.yml', gh }))[1]?.state).toBe('ok');
  });

  it('names a missing Ubicloud App on the organization', async () => {
    const { gh } = fakeGh(healthy({ [INSTALLS]: { total_count: 1, installations: [{ app_slug: 'renovate' }] } }));
    const ubicloud = (await ciDoctor({ environments: [PRODUCTION, STAGING], workflow: 'deploy.yml', gh }))[2];
    expect(ubicloud?.state).toBe('problem');
    expect(ubicloud?.lines[0]).toContain('the Ubicloud GitHub App is not installed on acme, so the jobs of production wait for a runner');
  });

  it('says that it cannot check the Ubicloud App when the token cannot list installations', async () => {
    const { gh } = fakeGh(healthy({ [INSTALLS]: { code: 1, stdout: '', stderr: 'gh: Resource not accessible by integration (HTTP 403)' } }));
    const ubicloud = (await ciDoctor({ environments: [PRODUCTION], workflow: 'deploy.yml', gh }))[2];
    expect(ubicloud).toEqual({
      check: 'ubicloud',
      state: 'unknown',
      lines: ['cannot check the Ubicloud GitHub App: the token cannot list the installations of acme: gh: Resource not accessible by integration (HTTP 403)'],
    });
  });

  it('skips the Ubicloud check when no environment runs on Ubicloud', async () => {
    const { gh, calls } = fakeGh(healthy());
    const findings = await ciDoctor({ environments: [STAGING], workflow: 'deploy.yml', gh });
    expect(findings.map((f) => f.check)).toEqual(['secrets', 'billing']);
    expect(calls).not.toContain(REPO);
  });

  it('reads names only, so no output line holds a secret value', async () => {
    // A gh that answered with a value would show it here: the doctor never asks for one.
    const { gh, calls } = fakeGh(healthy({ [SECRETS]: [{ name: 'GHCR_TOKEN', value: SECRET_VALUE }] }));
    const lines = doctorLines(await ciDoctor({ environments: [PRODUCTION], workflow: 'deploy.yml', gh }));
    expect(lines.join('\n')).not.toContain(SECRET_VALUE);
    expect(calls.filter((c) => c.startsWith('secret'))).toEqual([SECRETS]);
  });

  it('prints the state and the check of each finding before its text', async () => {
    const { gh } = fakeGh(healthy());
    expect(doctorLines(await ciDoctor({ environments: [STAGING], workflow: 'deploy.yml', gh }))).toEqual([
      'ok       secrets   the repository secrets hold every key of staging',
      'ok       billing   no billing block in the last 5 runs of deploy.yml',
    ]);
  });
});

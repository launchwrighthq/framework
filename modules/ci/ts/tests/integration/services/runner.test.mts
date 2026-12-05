import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { auditWorkflow, loadWorkflow, parseWorkflow, type RunOptions, runWorkflow, SHIMS, type SecretSource } from '../../../src/index.mts';
import { FIXTURES, sink, tempRepo } from '../../support/repo.mts';

const ECHO = join(FIXTURES, 'workflows', 'echo.yml');
const GITHUB = { repository: 'acme/demo', ref: 'refs/heads/main', ref_name: 'main', event_name: 'push', sha: 'abc123', actor: 'local' };

function options(extra: Partial<RunOptions> = {}): RunOptions & { lines: string[] } {
  const out = sink();
  return { projectRoot: process.cwd(), github: GITHUB, log: out.write, lines: out.lines, ...extra };
}

async function rejection(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

describe('the local runner', () => {
  it('runs a job with echo steps: env, github context, outputs and $GITHUB_ENV', async () => {
    const opts = options({ job: 'first' });
    const report = await runWorkflow(await loadWorkflow(ECHO), opts);
    expect(report.ok).toBe(true);
    expect(report.jobs.first).toMatchObject({ result: 'success', outputs: { word: 'lantern' } });
    expect(opts.lines).toContain('     hello from acme/demo');
    expect(opts.lines).toContain('     later is set-by-env-file');
    expect(opts.lines).toContain('  -- only on a pull request: skipped');
  });

  it('--job runs the job and the jobs it needs, with needs outputs, matrix and functions', async () => {
    const opts = options({ job: 'second' });
    const report = await runWorkflow(await loadWorkflow(ECHO), opts);
    expect(Object.keys(report.jobs)).toEqual(['first', 'second']);
    expect(opts.lines).toContain('     lantern small a-b');
    expect(opts.lines).toContain('     lantern large a-b');
    expect(opts.lines.filter((l) => l === '     functions ok')).toHaveLength(2);
    expect(opts.lines).toContain('     {"size":"small"}');
  });

  it('a failed step stops the job; always() and failure() still run; a dependent job is skipped', async () => {
    const opts = options({ secrets: { get: async () => 'x' } });
    const report = await runWorkflow(await loadWorkflow(ECHO), opts);
    expect(report.ok).toBe(false);
    expect(report.jobs.broken?.result).toBe('failure');
    expect(report.jobs['after-broken']?.result).toBe('skipped');
    expect(report.jobs.second?.result).toBe('success');
    expect(opts.lines).toContain('  -- after the failure: skipped');
    expect(opts.lines).toContain('     cleanup ran');
    expect(opts.lines).toContain('     failure seen');
    expect(opts.lines).not.toContain('     should not run');
  });

  it('reads secrets from the secret source and masks each value in the log', async () => {
    const asked: string[] = [];
    const secrets: SecretSource = {
      async get(key) {
        asked.push(key);
        return key === 'DEPLOY_TOKEN' ? 'tok-9f8e7d' : undefined;
      },
    };
    const opts = options({ job: 'secret', secrets });
    const report = await runWorkflow(await loadWorkflow(ECHO), opts);
    expect(report.ok).toBe(true);
    expect(asked).toEqual(['DEPLOY_TOKEN']);
    expect(opts.lines).toContain('     token is ***');
    expect(opts.lines.join('\n')).not.toContain('tok-9f8e7d');
  });

  it('a missing secret or a missing store rejects with ci.run.secrets and names the key only', async () => {
    const wf = await loadWorkflow(ECHO);
    const none = await rejection(runWorkflow(wf, options({ job: 'secret' })));
    expect(none.code).toBe('ci.run.secrets');
    expect(none.message).toContain('DEPLOY_TOKEN');
    const missing = await rejection(runWorkflow(wf, options({ job: 'secret', secrets: { get: async () => undefined } })));
    expect(missing.message).toBe('the secret store has no DEPLOY_TOKEN');
  });

  it('an unknown job rejects with ci.run.job and lists the jobs', async () => {
    const err = await rejection(runWorkflow(await loadWorkflow(ECHO), options({ job: 'nope' })));
    expect(err.code).toBe('ci.run.job');
    expect(err.message).toContain('first, second');
  });

  it('a uses: without a shim fails the audit before any step runs, with a clear message', async () => {
    const wf = parseWorkflow(
      ['jobs:', '  build:', '    runs-on: x', '    steps:', '      - run: echo first', '      - uses: aws-actions/amazon-ecr-login@v2'].join('\n'),
      'build.yml',
    );
    const opts = options();
    const err = await rejection(runWorkflow(wf, opts));
    expect(err.code).toBe('ci.run.audit');
    expect(err.message).toContain(
      `build/aws-actions/amazon-ecr-login@v2: uses aws-actions/amazon-ecr-login@v2, which has no local shim; lw ci run supports the actions ${Object.keys(SHIMS).sort().join(', ')}`,
    );
    expect(opts.lines).toEqual([]);
  });

  it('the audit refuses remote reusable workflows, unknown keys, matrix include and secrets by value', () => {
    const wf = parseWorkflow(
      [
        'jobs:',
        '  a:',
        '    uses: acme/shared/.github/workflows/other.yml@v1',
        '  b:',
        '    runs-on: x',
        '    services: {}',
        '    strategy:',
        '      matrix:',
        '        include: [{ x: 1 }]',
        '    steps:',
        "      - run: echo ${{ secrets[env.NAME] }}",
        '        shell: bash',
      ].join('\n'),
      'odd.yml',
    );
    const problems = auditWorkflow(wf, new Set(Object.keys(SHIMS)));
    expect(problems).toEqual(
      expect.arrayContaining([
        'a: uses acme/shared/.github/workflows/other.yml@v1: only a reusable workflow of this repository (./.github/workflows/<file>.yml) runs here',
        'b: unknown job key services',
        'b: matrix include is not supported here',
        'b/run: unknown step key shell',
        'secrets[...] by value is not supported; name each secret as secrets.NAME',
      ]),
    );
  });

  it('the checkout shim copies the working tree, and setup-node checks the major version', async () => {
    const repo = tempRepo({ 'hello.txt': 'from the repo\n' });
    repo.write('untracked.txt', 'new file\n');
    const major = process.versions.node.split('.')[0];
    const wf = parseWorkflow(
      [
        'jobs:',
        '  check:',
        '    runs-on: x',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '        with: { fetch-depth: 0 }',
        '      - uses: actions/setup-node@v4',
        `        with: { node-version: ${major}, cache: npm }`,
        '      - run: cat hello.txt untracked.txt',
        '  old-node:',
        '    runs-on: x',
        '    steps:',
        '      - uses: actions/setup-node@v4',
        '        with: { node-version: 12 }',
      ].join('\n'),
      'check.yml',
    );
    const opts = options({ projectRoot: repo.root });
    const report = await runWorkflow(wf, opts);
    expect(report.jobs.check?.result).toBe('success');
    expect(opts.lines).toContain('     from the repo');
    expect(opts.lines).toContain('     new file');
    expect(report.jobs['old-node']?.result).toBe('failure');
    expect(opts.lines.some((l) => l.includes(`actions/setup-node: node 12 required, this machine has ${process.versions.node}`))).toBe(true);
  });

  it('a step over its timeout-minutes fails, and continue-on-error keeps the job green', async () => {
    const wf = parseWorkflow(
      [
        'jobs:',
        '  a:',
        '    runs-on: x',
        '    steps:',
        '      - run: exit 1',
        '        continue-on-error: true',
        '      - run: echo still here',
        '  slow:',
        '    runs-on: x',
        '    steps:',
        '      - run: sleep 60',
        '        timeout-minutes: 0.005',
      ].join('\n'),
      'soft.yml',
    );
    const opts = options();
    const started = Date.now();
    const report = await runWorkflow(wf, opts);
    expect(report.jobs.a?.result).toBe('success');
    expect(opts.lines).toContain('     still here');
    expect(report.jobs.slow?.result).toBe('failure');
    expect(opts.lines).toContain('  !! the step ran over timeout-minutes 0.005');
    // The slow step sleeps 60 s: an end well before that proves timeout-minutes killed it, also under load.
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it('upload-artifact keeps a folder per matrix entry, and download-artifact gives them to a later job', async () => {
    const repo = tempRepo();
    const wf = parseWorkflow(
      [
        'name: artifacts',
        'on: push',
        'jobs:',
        '  make:',
        '    runs-on: x',
        '    strategy:',
        '      matrix:',
        '        part: [1, 2]',
        '    steps:',
        '      - run: mkdir -p out && echo "part ${{ matrix.part }}" > out/part.txt',
        '      - uses: actions/upload-artifact@v4',
        '        with:',
        '          name: out-${{ matrix.part }}',
        '          path: out',
        '          if-no-files-found: error',
        '  read:',
        '    needs: make',
        '    runs-on: x',
        '    steps:',
        '      - uses: actions/download-artifact@v4',
        '        with:',
        '          pattern: out-*',
        '          path: all',
        '      - run: cat all/out-1/part.txt all/out-2/part.txt',
        '  missing:',
        '    runs-on: x',
        '    steps:',
        '      - uses: actions/upload-artifact@v4',
        '        with: { name: none, path: no-such-folder, if-no-files-found: error }',
      ].join('\n'),
      'artifacts.yml',
    );
    expect(auditWorkflow(wf, new Set(Object.keys(SHIMS)))).toEqual([]);
    const opts = options({ projectRoot: repo.root });
    const report = await runWorkflow(wf, opts);
    expect(report.jobs.read?.result).toBe('success');
    expect(opts.lines).toContain('     part 1');
    expect(opts.lines).toContain('     part 2');
    expect(report.jobs.missing?.result).toBe('failure');
    expect(opts.lines.some((l) => l.includes('actions/upload-artifact: no-such-folder holds no file'))).toBe(true);
  });
});

describe('the local runner: vars and reusable workflows', () => {
  const VARS_WORKFLOW = ['jobs:', '  show:', '    runs-on: x', '    steps:', '      - run: echo "region=${{ vars.REGION }} unset=[${{ vars.NOT_SET }}]"'].join('\n');

  it('reads vars.X from the variable source and gives an unset variable as empty text', async () => {
    const opts = options({ vars: { list: async () => ({ REGION: 'fra1', OTHER: 'x' }) } });
    const report = await runWorkflow(parseWorkflow(VARS_WORKFLOW, 'vars.yml'), opts);
    expect(report.ok).toBe(true);
    expect(opts.lines).toContain('     region=fra1 unset=[]');
    expect(opts.lines).toContain('vars: NOT_SET not set, empty here');
  });

  it('refuses a workflow that reads vars when no variable source is set', async () => {
    const err = await rejection(runWorkflow(parseWorkflow(VARS_WORKFLOW, 'vars.yml'), options()));
    expect(err.code).toBe('ci.run.vars');
    expect(err.message).toContain('NOT_SET, REGION');
  });

  it('runs a local reusable workflow with its inputs, inherited secrets and outputs', async () => {
    const repo = tempRepo({
      '.github/workflows/build.yml': [
        'on:',
        '  workflow_call:',
        '    inputs:',
        '      who: { type: string, required: true }',
        '      times: { type: number, default: 2 }',
        '    outputs:',
        '      said:',
        '        value: ${{ jobs.speak.outputs.said }}',
        'jobs:',
        '  speak:',
        '    runs-on: x',
        '    outputs:',
        '      said: ${{ steps.s.outputs.said }}',
        '    steps:',
        '      - id: s',
        '        run: |',
        '          echo "hello ${{ inputs.who }} x${{ inputs.times }} token=${{ secrets.DEPLOY_TOKEN }}"',
        '          echo "said=hello-${{ inputs.who }}" >> "$GITHUB_OUTPUT"',
      ].join('\n'),
    });
    const wf = parseWorkflow(
      [
        'jobs:',
        '  call:',
        '    uses: ./.github/workflows/build.yml',
        '    with: { who: "${{ github.ref_name }}" }',
        '    secrets: inherit',
        '  after:',
        '    needs: call',
        '    runs-on: x',
        '    steps:',
        '      - run: echo "got ${{ needs.call.outputs.said }}"',
      ].join('\n'),
      'deploy.yml',
    );
    const value = 'tok-5a5a5a';
    const opts = options({ projectRoot: repo.root, secrets: { get: async (k) => (k === 'DEPLOY_TOKEN' ? value : undefined) } });
    const report = await runWorkflow(wf, opts);
    expect(report.ok).toBe(true);
    expect(report.jobs.call).toMatchObject({ result: 'success', outputs: { said: 'hello-main' } });
    expect(opts.lines).toContain('== call/speak');
    expect(opts.lines).toContain(`     hello main x2 token=${'*'.repeat(3)}`);
    expect(opts.lines).toContain('     got hello-main');
    expect(opts.lines.join('\n')).not.toContain(value);
  });

  it('refuses a call that leaves out a required input of the reusable workflow', async () => {
    const repo = tempRepo({
      '.github/workflows/build.yml': ['on:', '  workflow_call:', '    inputs:', '      who: { type: string, required: true }', 'jobs:', '  a:', '    runs-on: x', '    steps:', '      - run: echo hi'].join('\n'),
    });
    const wf = parseWorkflow(['jobs:', '  call:', '    uses: ./.github/workflows/build.yml'].join('\n'), 'deploy.yml');
    const err = await rejection(runWorkflow(wf, options({ projectRoot: repo.root })));
    expect(err).toMatchObject({ code: 'ci.run.inputs', message: 'call: .github/workflows/build.yml needs input who' });
  });

  it('refuses a reusable workflow file without on.workflow_call before any step runs', async () => {
    const repo = tempRepo({ '.github/workflows/plain.yml': ['on: push', 'jobs:', '  a:', '    runs-on: x', '    steps:', '      - run: echo hi'].join('\n') });
    const wf = parseWorkflow(['jobs:', '  call:', '    uses: ./.github/workflows/plain.yml'].join('\n'), 'deploy.yml');
    const opts = options({ projectRoot: repo.root });
    const err = await rejection(runWorkflow(wf, opts));
    expect(err).toMatchObject({ code: 'ci.run.audit', message: '.github/workflows/plain.yml has no on.workflow_call, so call cannot call it' });
    expect(opts.lines).toEqual([]);
  });
});

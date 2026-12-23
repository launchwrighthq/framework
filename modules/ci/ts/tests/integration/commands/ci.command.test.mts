import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deployProvider } from '@launchwrighthq/deploy';
import { type App, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { testingProvider } from '@launchwrighthq/testing';
import { moduleSteps } from '../../../src/commands/verify.command.mts';
import { ciCommand, ciProvider, type GhRunner, verifyCommand } from '../../../src/index.mts';
import { FIXTURES, sink, tempRepo } from '../../support/repo.mts';

async function boot(ci: Record<string, unknown>, testing: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({ providers: [testingProvider, ciProvider], config: { ci, testing } });
  await app.boot();
  return app;
}

/** An app with the deploy module, so lw ci reads the steps of deploy/environments.toml. */
async function bootDeploy(ci: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({ providers: [testingProvider, ciProvider, deployProvider], config: { ci, deploy: {} } });
  await app.boot();
  return app;
}

/** Two environments with a branch and one without. The fake step names the keys it requires. */
function environments(productionRunner: string): string {
  return [
    '[environments.production]',
    'branch = "main"',
    `runner = "${productionRunner}"`,
    '',
    '[[environments.production.steps]]',
    'kind = "fake"',
    'name = "images"',
    'requires = ["GHCR_TOKEN", "TAILSCALE_AUTHKEY"]',
    '',
    '[environments.staging]',
    'extends = "production"',
    'branch = "staging"',
    'runner = "github"',
    '',
    '[environments.preview]',
    'extends = "production"',
    '',
  ].join('\n');
}

const RECORD = 'verify: failures ';

/** A stand-in for `lw`: it prints its arguments and exits with `code`. */
function fakeLw(code = 0): string[] {
  return ['bash', '-c', `echo "lw $*"; exit ${code}`, 'lw'];
}

function io(app: App, cwd: string, lw: string[] = fakeLw(), env: Record<string, string | undefined> = {}) {
  const out = sink();
  const err = sink();
  return { opts: { app, cwd, out: out.write, err: err.write, lw, env }, out: out.lines, err: err.lines };
}

/** A stand-in for `lw` that writes its arguments to lw-args.txt in the project root. */
const argsLw = ['bash', '-c', 'echo "lw $*" > lw-args.txt', 'lw'];

/** A stand-in for `lw` that adds a line with its arguments to lw-args.txt, one per call. */
const appendLw = ['bash', '-c', 'echo "lw $*" >> lw-args.txt', 'lw'];

describe('lw verify', () => {
  it('--target and --local send the lw test step to the named place', async () => {
    const repo = tempRepo();
    const app = await boot({}, { targets: { full: 'devbox-ssh' } });
    const run = io(app, repo.root, argsLw);
    expect(await verifyCommand.run(['--target', 'devbox-runpod'], run.opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --base main --target devbox-runpod\n');
    expect(await verifyCommand.run(['--local'], run.opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --base main --local\n');
  });

  it('runs lw test on testing.targets.full without --target', async () => {
    const repo = tempRepo();
    const app = await boot({}, { targets: { full: 'devbox-ssh' } });
    expect(await verifyCommand.run([], io(app, repo.root, argsLw).opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --base main --devbox\n');
  });

  it('takes the testing defaults in an app without the testing provider', async () => {
    const repo = tempRepo();
    const app = createApp({ providers: [ciProvider], config: { ci: {} } });
    await app.boot();
    expect(await verifyCommand.run([], io(app, repo.root, argsLw).opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --base main --direct\n');
  });

  it('starts the test runners here with CI=true unless a flag names the place', async () => {
    const repo = tempRepo();
    const app = await boot({}, { targets: { full: 'devbox-ssh' } });
    expect(await verifyCommand.run([], io(app, repo.root, argsLw, { CI: 'true' }).opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --base main --direct\n');
    expect(await verifyCommand.run(['--target', 'actions'], io(app, repo.root, argsLw, { CI: 'true' }).opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --base main --target actions\n');
  });

  describe('the budget of the lw test step', () => {
    // `lw check` keeps a wide budget of its own, so only the lw test step meets the 500 ms budget.
    const gate = { budgetMs: 500, gate: [{ name: 'lw check', cmd: 'true', budgetMs: 60_000 }] };
    /** A stand-in for `lw` whose `lw test` runs 2 s, past the 500 ms budget. */
    const slowTestLw = ['bash', '-c', 'if [ "$1" = test ]; then sleep 2; fi; echo "lw $*"', 'lw'];
    /** The report line of the step `name`, without the `verify:` header lines. */
    const stepOf = (out: string[], name: string): string | undefined => out.find((l) => !l.startsWith('verify:') && l.split(/\s{2,}/)[1] === name);

    it('gives no budget kill to lw test on a devbox target, from config or from --target', async () => {
      const repo = tempRepo();
      const app = await boot(gate, { targets: { full: 'devbox-ssh' } });
      const ssh = io(app, repo.root, slowTestLw);
      expect(await verifyCommand.run(['--all'], ssh.opts)).toBe(0);
      expect(ssh.out[0]).toBe('verify: lw test runs devbox verify on devbox-ssh with no budget kill');
      expect(stepOf(ssh.out, 'lw test')).toMatch(/^ok {4}lw test +\d+\.\ds$/);
      const runpod = io(app, repo.root, slowTestLw);
      expect(await verifyCommand.run(['--all', '--target', 'devbox-runpod'], runpod.opts)).toBe(0);
      expect(runpod.out[0]).toBe('verify: lw test runs devbox verify on devbox-runpod with no budget kill');
    });

    it('kills lw test on a local target past its budget and reports it hung', async () => {
      const repo = tempRepo();
      const app = await boot(gate, { targets: { full: 'devbox-ssh' } });
      const local = io(app, repo.root, slowTestLw);
      expect(await verifyCommand.run(['--all', '--local'], local.opts)).toBe(1);
      expect(local.out.some((l) => l.includes('no budget kill'))).toBe(false);
      expect(stepOf(local.out, 'lw test')).toMatch(/^hung {2}lw test +\d+\.\ds  no end within its 0\.5s budget, killed$/);
      expect(local.out.at(-1)).toBe(`${RECORD}${JSON.stringify({ 'lw test': { code: 124, attributable: false, failedFiles: [] } })}`);
    });

    it('keeps the budget of a ci.gate step that runs on a devbox target', async () => {
      const repo = tempRepo();
      const app = await boot({ ...gate, gate: [...gate.gate, { name: 'remote', cmd: 'slow', on: 'target' }] }, { targets: { full: 'devbox-ssh' } });
      const execLw = ['bash', '-c', 'if [ "$1" = test ] && [ "$2" = exec ]; then sleep 2; fi; echo "lw $*"', 'lw'];
      const run = io(app, repo.root, execLw);
      expect(await verifyCommand.run(['--all'], run.opts)).toBe(1);
      expect(stepOf(run.out, 'remote')).toMatch(/^hung {2}remote +\d+\.\ds  no end within its 0\.5s budget, killed$/);
      expect(stepOf(run.out, 'lw test')).toMatch(/^ok {4}lw test +\d+\.\ds$/);
    });
  });

  it('runs ci.gate with test impact and exits 1 on a red step', async () => {
    const repo = tempRepo({ 'apps/api/a.ts': 'a\n' });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.write('apps/api/a.ts', 'b\n');
    const app = await boot({
      gate: [
        { name: 'lint', cmd: 'true' },
        { name: 'test:web', cmd: 'false', when: ['apps/web/**'] },
      ],
    });
    const green = io(app, repo.root);
    expect(await verifyCommand.run([], green.opts)).toBe(0);
    expect(green.out.map((l) => l.split(/\s+/)[0])).toEqual(['verify:', 'ok', 'skip', 'ok', 'ok', 'verify:']);
    const all = io(app, repo.root);
    expect(await verifyCommand.run(['--all'], all.opts)).toBe(1);
  });

  it('prints the result record of a red run: one entry per failed step, with the failed files of lw test', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'lint', cmd: 'exit 3' }, { name: 'types', cmd: 'true' }, { name: 'slow', cmd: 'sleep 60', budgetMs: 300 }] });
    const test = { code: 1, attributable: true, failedFiles: ['tests/unit/a.test.mts'] };
    const redLw = ['bash', '-c', `echo 'lw test: red'; echo '${RECORD}${JSON.stringify({ test })}'; exit 1`, 'lw'];
    const red = io(app, repo.root, redLw);
    expect(await verifyCommand.run(['--all'], red.opts)).toBe(1);
    const records = red.out.filter((l) => l.startsWith(RECORD));
    expect(records).toHaveLength(1);
    expect(red.out.at(-1)).toBe(records[0]);
    expect(JSON.parse((records[0] as string).slice(RECORD.length))).toEqual({
      lint: { code: 3, attributable: false, failedFiles: [] },
      slow: { code: 124, attributable: false, failedFiles: [] },
      'lw check': { code: 1, attributable: false, failedFiles: [] },
      'lw test': test,
    });

    const green = io(await boot({ gate: [{ name: 'types', cmd: 'true' }] }), repo.root);
    expect(await verifyCommand.run(['--all'], green.opts)).toBe(0);
    expect(green.out.filter((l) => l.startsWith(RECORD))).toEqual([]);
  });

  it('--retry-failed runs again only the steps that did not pass in the last run', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'lint', cmd: 'echo lint >> runs.log', when: ['src/**'] }, { name: 'flaky', cmd: 'test -f fixed.flag' }] });
    expect(await verifyCommand.run(['--no-test', '--all'], io(app, repo.root).opts)).toBe(1);
    expect(readFileSync(join(repo.root, 'runs.log'), 'utf8')).toBe('lint\n');
    // The flag file is the fix. It matches no `when` of lint, so lint stays carried.
    repo.write('fixed.flag', '');
    const retry = io(app, repo.root);
    expect(await verifyCommand.run(['--no-test', '--all', '--retry-failed'], retry.opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'runs.log'), 'utf8')).toBe('lint\n');
    expect(retry.out).toContain('skip  lint      -      passed in the last run, --retry-failed');
  });

  it('--retry-failed without a record of an earlier run exits 2 and says why', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'lint', cmd: 'true' }] });
    const run = io(app, repo.root);
    expect(await verifyCommand.run(['--retry-failed'], run.opts)).toBe(2);
    expect(run.err[0]).toBe('--retry-failed needs the record of an earlier lw verify in .lw/verify/record.json; run lw verify first');
  });

  it('refuses a flag that it does not know', async () => {
    const app = await boot({});
    const a = io(app, '/project');
    expect(await verifyCommand.run(['--remote'], a.opts)).toBe(2);
    expect(a.err[0]).toMatch(/^Unknown option '--remote'/);
    const b = io(app, '/project');
    expect(await verifyCommand.run(['--no-test', '--devbox'], b.opts)).toBe(2);
    expect(b.err[0]).toBe('--devbox names the place of the lw test step; --no-test leaves that step out');
    const c = io(app, '/project');
    expect(await verifyCommand.run(['--target', 'devbox-ssh'], c.opts)).toBe(2);
    expect(c.err[0]).toBe('write --devbox, not --target devbox-ssh');
  });

  it('runs lw test after the ci.gate steps with --all and --base', async () => {
    const repo = tempRepo();
    repo.git('branch', 'develop');
    const app = await boot({ gate: [{ name: 'lint', cmd: 'echo lint' }] });
    const run = io(app, repo.root, argsLw);
    expect(await verifyCommand.run(['--all', '--base', 'develop'], run.opts)).toBe(0);
    expect(run.out.slice(1, -1).map((l) => l.split(/\s{2,}/)[1])).toEqual(['lint', 'lw check', 'lw test']);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test --gate --all --base develop --direct\n');
  });

  it('sends a ci.gate step with on target through lw test exec on the test target', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'checks', cmd: 'pnpm -r typecheck', on: 'target' }] }, { targets: { full: 'devbox-ssh' } });
    const run = io(app, repo.root, appendLw);
    expect(await verifyCommand.run(['--no-test', '--all'], run.opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw test exec --devbox pnpm -r typecheck\nlw check\n');
  });

  it('leaves a ci.gate step of .devbox/steps to devbox verify, and runs the other steps here', async () => {
    const repo = tempRepo({ '.devbox/steps': 'type-check -- pnpm typecheck\nts:web runner=vitest dir=web/ -- vitest run\n' });
    const gate = [{ name: 'Type check', cmd: 'touch types.txt' }, { name: 'notes', cmd: 'touch notes.txt', after: ['Type check'] }];
    const app = await boot({ gate }, { targets: { full: 'devbox-ssh' } });
    const run = io(app, repo.root, argsLw);
    expect(await verifyCommand.run(['--all'], run.opts)).toBe(0);
    expect(run.out[1]).toBe('verify: devbox runs Type check from .devbox/steps');
    expect([existsSync(join(repo.root, 'types.txt')), existsSync(join(repo.root, 'notes.txt'))]).toEqual([false, true]);
    // With no lw test step, nothing else runs the step.
    expect(await verifyCommand.run(['--all', '--no-test'], run.opts)).toBe(0);
    expect(existsSync(join(repo.root, 'types.txt'))).toBe(true);
  });

  it('refuses a .devbox/steps that sync wrote for another ci.gate, and names the fix', async () => {
    const generated = '# Written by lw test targets sync from the test folders, the module manifests and the project config.\n';
    const repo = tempRepo({ '.devbox/steps': `${generated}notes -- old command\n\n# devbox:custom\n` });
    const app = await boot({ gate: [{ name: 'notes', cmd: 'new command' }] }, { targets: { full: 'devbox-ssh' } });
    const run = io(app, repo.root, argsLw);
    expect(await verifyCommand.run([], run.opts)).toBe(1);
    expect(run.err[0]).toContain('.devbox/steps differs from ci.gate');
    expect(run.err[0]).toContain('lw test targets sync');
    expect(existsSync(join(repo.root, 'lw-args.txt'))).toBe(false);
  });

  it('runs a ci.gate step without on here, with no lw test exec around it', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'here', cmd: 'echo here > here.txt' }] }, { targets: { full: 'devbox-ssh' } });
    const run = io(app, repo.root, argsLw);
    expect(await verifyCommand.run(['--no-test', '--all'], run.opts)).toBe(0);
    expect(readFileSync(join(repo.root, 'here.txt'), 'utf8')).toBe('here\n');
  });

  it('runs only the ci.gate steps with --no-test', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'lint', cmd: 'echo lint' }] });
    const run = io(app, repo.root, ['bash', '-c', '[ "$1" != test ]', 'lw']);
    expect(await verifyCommand.run(['--no-test', '--all'], run.opts)).toBe(0);
    expect(run.out.slice(1, -1).map((l) => l.split(/\s{2,}/)[1])).toEqual(['lint', 'lw check']);
  });

  it('runs only lw test when ci.gate is empty, and is red when lw test is red', async () => {
    const repo = tempRepo();
    const app = await boot({});
    const red = io(app, repo.root, fakeLw(1));
    expect(await verifyCommand.run([], red.opts)).toBe(1);
    expect(red.out[1]).toMatch(/^fail {2}lw check +\d+\.\ds  exit 1$/);
    expect(red.out[2]).toMatch(/^fail {2}lw test +\d+\.\ds  exit 1$/);
    expect(red.err).toEqual(['  | lw check', '  | lw test --gate --base main --direct']);
  });

  it('runs lw check, lw contract --check with the api module and lw qa check with the qa module after the ci.gate steps', async () => {
    const repo = tempRepo();
    const app = await boot({ gate: [{ name: 'lint', cmd: 'echo lint' }] });
    const run = io(app, repo.root, appendLw);
    expect(await verifyCommand.run(['--all'], { ...run.opts, modules: ['kernel', 'ci', 'api', 'qa'] })).toBe(0);
    expect(run.out.slice(1, -1).map((l) => l.split(/\s{2,}/)[1])).toEqual(['lint', 'lw check', 'lw contract --check', 'lw qa check', 'lw test']);
    expect(readFileSync(join(repo.root, 'lw-args.txt'), 'utf8')).toBe('lw check\nlw contract --check\nlw qa check\nlw test --gate --all --base main --direct\n');
  });

  it('fails the gate when lw check finds a misplaced file, and names the step in the result record', async () => {
    const repo = tempRepo();
    const app = await boot({});
    const checkLw = ['bash', '-c', 'if [ "$1" = check ]; then echo "apps/api/src/stray.mts: layout: outside the project anatomy"; exit 1; fi', 'lw'];
    const red = io(app, repo.root, checkLw);
    expect(await verifyCommand.run(['--all'], { ...red.opts, modules: ['ci'] })).toBe(1);
    expect(red.out[1]).toMatch(/^fail {2}lw check +\d+\.\ds  exit 1$/);
    expect(red.err).toEqual(['  | apps/api/src/stray.mts: layout: outside the project anatomy']);
    expect(red.out.at(-1)).toBe(`${RECORD}${JSON.stringify({ 'lw check': { code: 1, attributable: false, failedFiles: [] } })}`);
  });

  it('adds no api or qa step without its module, and no step twice when ci.gate has it by name or by command', async () => {
    const own = [
      { name: 'lw qa check', cmd: 'echo own' },
      { name: 'layout', cmd: 'lw check' },
      { name: 'contracts', cmd: ' lw contract --check ' },
    ];
    expect(moduleSteps(['lw'], ['api', 'qa'], own)).toEqual([]);
    expect(moduleSteps(['lw'], ['api', 'qa'], own.slice(1)).map((s) => s.name)).toEqual(['lw qa check']);
    const repo = tempRepo();
    const none = io(await boot({}), repo.root);
    expect(await verifyCommand.run(['--all', '--no-test'], { ...none.opts, modules: ['ci'] })).toBe(0);
    expect(none.out.slice(1, -1).map((l) => l.split(/\s{2,}/)[1])).toEqual(['lw check']);
  });
});

describe('lw ci', () => {
  it('workflows writes the stubs for ci.runner and the Dockerfile of each app with an image, and --check reports drift', async () => {
    const repo = tempRepo();
    const app = await boot({ runner: 'self-hosted', labels: ['self-hosted', 'gpu'] });
    const first = io(app, repo.root);
    expect(await ciCommand.run(['workflows'], first.opts)).toBe(0);
    expect(first.out).toEqual([
      'skip     .github/workflows/deploy.yml  (no deploy/environments.toml)',
      'written  .github/workflows/gate.yml',
      'written  .github/workflows/images.yml',
      'written  .github/workflows/release.yml',
      'written  apps/api/Dockerfile',
      'written  apps/ai/Dockerfile',
      'written  .dockerignore',
    ]);
    expect(readFileSync(join(repo.root, 'apps/ai/Dockerfile'), 'utf8')).toMatch(/^CMD \["python", "-m", "ai"\]$/m);
    const gate = parse(readFileSync(join(repo.root, '.github/workflows/gate.yml'), 'utf8')) as { jobs: { verify: { 'runs-on': unknown } } };
    expect(gate.jobs.verify['runs-on']).toEqual(['self-hosted', 'gpu']);
    expect(await ciCommand.run(['workflows', '--check'], io(app, repo.root).opts)).toBe(0);
    const other = await boot({ runner: 'ubicloud' });
    const drift = io(other, repo.root);
    expect(await ciCommand.run(['workflows', '--check'], drift.opts)).toBe(1);
    expect(drift.out.slice(0, 2)).toEqual(['skip     .github/workflows/deploy.yml  (no deploy/environments.toml)', 'differs  .github/workflows/gate.yml']);
  });

  it('run <workflow> --job runs a workflow from ci.workflows on this machine', async () => {
    const repo = tempRepo();
    mkdirSync(join(repo.root, '.github/workflows'), { recursive: true });
    copyFileSync(join(FIXTURES, 'workflows', 'echo.yml'), join(repo.root, '.github/workflows/echo.yml'));
    const app = await boot({});
    const { opts, out } = io(app, repo.root);
    expect(await ciCommand.run(['run', 'echo', '--job', 'first'], opts)).toBe(0);
    expect(out).toContain(`     hello from local/${repo.root.split('/').at(-1)}`);
    expect(await ciCommand.run(['run', 'echo', '--job=broken'], io(app, repo.root).opts)).toBe(1);
  });

  it('run refuses a missing workflow and a missing secret store with a clear message', async () => {
    const repo = tempRepo();
    const app = await boot({});
    const missing = io(app, repo.root);
    expect(await ciCommand.run(['run', 'deploy'], missing.opts)).toBe(1);
    expect(missing.err[0]).toBe('lw ci run: no workflow deploy in .github/workflows; run lw ci workflows first');
    const secret = io(app, repo.root);
    expect(await ciCommand.run(['run', join(FIXTURES, 'workflows', 'echo.yml'), '--job', 'secret'], secret.opts)).toBe(1);
    expect(secret.err[0]).toContain('reads secrets DEPLOY_TOKEN, and no secret store is set');
    expect(await ciCommand.run(['run'], io(app, repo.root).opts)).toBe(2);
  });

  it('prune --apply deletes the stale manifests of ci.registry.repositories', async () => {
    const old = '2020-01-01T00:00:00Z';
    const app = await boot({
      registry: {
        repositories: ['app'],
        keepNewest: 1,
        drivers: { fake: { repositories: { app: [{ digest: `sha256:${'a'.repeat(64)}`, updatedAt: old }, { digest: `sha256:${'b'.repeat(64)}`, updatedAt: '2019-01-01T00:00:00Z' }] } } },
      },
    });
    const rehearsal = io(app, '/project');
    expect(await ciCommand.run(['prune'], rehearsal.opts)).toBe(0);
    expect(rehearsal.out).toContain(`  delete  ${'b'.repeat(12)}  untagged    -`);
    const apply = io(app, '/project');
    expect(await ciCommand.run(['prune', '--apply'], apply.opts)).toBe(0);
    expect(apply.out).toContain('garbage collection fake-gc-1 started');
    const unknown = io(app, '/project');
    expect(await ciCommand.run(['prune', '--registry', 'quay'], unknown.opts)).toBe(1);
    expect(unknown.err[0]).toContain('Unknown ci.registry driver "quay"');
  });

  it('workflows writes deploy.yml with one job per environment that has a branch', async () => {
    const repo = tempRepo({ 'deploy/environments.toml': environments('ubicloud-standard-4') });
    const run = io(await bootDeploy(), repo.root);
    expect(await ciCommand.run(['workflows'], run.opts)).toBe(0);
    expect(run.out[0]).toBe('written  .github/workflows/deploy.yml');
    type Job = { 'runs-on': string; steps: Array<{ name?: string; run?: string }> };
    const doc = parse(readFileSync(join(repo.root, '.github/workflows/deploy.yml'), 'utf8')) as { jobs: Record<string, Job> };
    expect(Object.keys(doc.jobs)).toEqual(['gate', 'production', 'staging']);
    expect([doc.jobs.production?.['runs-on'], doc.jobs.staging?.['runs-on']]).toEqual(['ubicloud-standard-4', 'ubuntu-24.04']);
    expect(doc.jobs.staging?.steps.find((s) => s.name === 'lw deploy run')?.run).toBe('npx lw deploy run staging --apply --json > deploy-record.json');
  });

  it('workflows --check fails and names the job when deploy.yml drifts from the environments file', async () => {
    const repo = tempRepo({ 'deploy/environments.toml': environments('ubicloud-standard-4') });
    const app = await bootDeploy();
    expect(await ciCommand.run(['workflows'], io(app, repo.root).opts)).toBe(0);
    expect(await ciCommand.run(['workflows', '--check'], io(app, repo.root).opts)).toBe(0);
    repo.write('deploy/environments.toml', environments('ubicloud-standard-8'));
    const drift = io(app, repo.root);
    expect(await ciCommand.run(['workflows', '--check'], drift.opts)).toBe(1);
    expect(drift.out.slice(0, 2)).toEqual(['differs  .github/workflows/deploy.yml', '         job production runs on ubicloud-standard-4, the environments file gives ubicloud-standard-8']);
  });

  it('workflows keeps a deploy.yml of the project when no environment has a branch', async () => {
    const own = 'name: deploy\non: workflow_dispatch\njobs: {}\n';
    const repo = tempRepo({ 'deploy/environments.toml': '[environments.production]\n\n[[environments.production.steps]]\nkind = "fake"\n', '.github/workflows/deploy.yml': own });
    const run = io(await bootDeploy(), repo.root);
    expect(await ciCommand.run(['workflows', '--force'], run.opts)).toBe(0);
    expect(run.out[0]).toBe('skip     .github/workflows/deploy.yml  (no environment of deploy/environments.toml has a branch)');
    expect(readFileSync(join(repo.root, '.github/workflows/deploy.yml'), 'utf8')).toBe(own);
  });

  it('workflows refuses an environments file that does not parse and names the field', async () => {
    const repo = tempRepo({ 'deploy/environments.toml': '[environments.production]\nbranch = 1\n' });
    const run = io(await bootDeploy(), repo.root);
    expect(await ciCommand.run(['workflows'], run.opts)).toBe(1);
    expect(run.err[0]).toMatch(/^lw ci workflows: .*environments\.production\.branch/);
  });

  it('doctor names the secrets that a CI environment lacks and exits 1', async () => {
    const repo = tempRepo({ 'deploy/environments.toml': environments('github') });
    const calls: string[] = [];
    const gh: GhRunner = async (args) => {
      calls.push(args.join(' '));
      if (args[0] === 'secret') return { code: 0, stdout: JSON.stringify([{ name: 'GHCR_TOKEN' }, { name: 'TAILSCALE_AUTHKEY_PRODUCTION' }]), stderr: '' };
      return { code: 0, stdout: '[]', stderr: '' };
    };
    const run = io(await bootDeploy(), repo.root);
    expect(await ciCommand.run(['doctor'], { ...run.opts, gh })).toBe(1);
    expect(run.out).toEqual([
      'problem  secrets   staging needs the repository secrets TAILSCALE_AUTHKEY. lw env push --store github --env ci sends them.',
      'ok       billing   no billing block in the last 5 runs of deploy.yml',
    ]);
    expect(calls).toEqual(['secret list --json name', 'run list --workflow deploy.yml --limit 5 --json databaseId,conclusion,displayTitle']);
  });
});

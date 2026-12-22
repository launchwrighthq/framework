import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { resolveApps } from '@launchwrighthq/kernel';
import {
  auditWorkflow,
  ciConfig,
  DEFAULT_IMAGE_APPS,
  DOCKERFILE_STUB,
  DOCKERIGNORE_STUB,
  imageApps,
  parseWorkflow,
  renderStubs,
  RUNS_ON_PLACEHOLDER,
  runsOn,
  SHIMS,
  STUBS_DIR,
  writeDockerfiles,
  writeStubs,
} from '../../../src/index.mts';
import { stubPath } from '../../support/repo.mts';

type Doc = { jobs: Record<string, { 'runs-on': unknown }> };
type GateStep = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Gate = { jobs: Record<string, { needs?: string; if?: string; 'timeout-minutes': number; strategy?: { matrix: { shard: number[] } }; steps: GateStep[] }> };
type Stamped = { jobs: Record<string, { needs?: string | string[]; env?: Record<string, string>; outputs?: Record<string, string>; steps: GateStep[] }> };

const STAMP = { LW_VERSION: '1.4.0', LW_RELEASE: '1842-a1b2c3d', LW_COMMIT: `a1b2c3d${'4'.repeat(33)}`, LW_BUILT_AT: '2026-11-20T10:31:07Z' };
const STAMP_OUTPUTS = {
  version: '${{ steps.stamp.outputs.LW_VERSION }}',
  release: '${{ steps.stamp.outputs.LW_RELEASE }}',
  commit: '${{ steps.stamp.outputs.LW_COMMIT }}',
  built_at: '${{ steps.stamp.outputs.LW_BUILT_AT }}',
};
const STAMP_ENV = {
  LW_VERSION: '${{ needs.stamp.outputs.version }}',
  LW_RELEASE: '${{ needs.stamp.outputs.release }}',
  LW_COMMIT: '${{ needs.stamp.outputs.commit }}',
  LW_BUILT_AT: '${{ needs.stamp.outputs.built_at }}',
};
const DIGEST = `sha256:${'d'.repeat(64)}`;

async function stub(file: string): Promise<{ file: string; text: string }> {
  const found = (await renderStubs(ciConfig.parse({}))).find((s) => s.file === file);
  if (!found) throw new Error(`no stub ${file}`);
  return found;
}

/** The script names of `apps/api/package.json` after the `manifests` stage of the image stub of a node app. */
async function reducedScripts(app: object, root: object = {}): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'lw-ci-manifests-'));
  await writeDockerfiles(dir, [{ name: 'api', runtime: 'node', path: 'apps/api' }]);
  const reduce = /^RUN node <<'EOF'\n(.*?)^EOF$/ms.exec(readFileSync(join(dir, DOCKERFILE_STUB), 'utf8'))?.[1];
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ packages: { '': {}, 'apps/api': {} } }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify(root));
  writeFileSync(join(dir, 'apps/api/package.json'), JSON.stringify(app));
  const run = spawnSync(process.execPath, ['-'], { cwd: dir, input: reduce ?? 'process.exit(9)', encoding: 'utf8' });
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  return Object.keys((JSON.parse(readFileSync(join(dir, 'apps/api/package.json'), 'utf8')) as { scripts: object }).scripts);
}

describe('the workflow stubs', () => {
  it.each([
    [{ runner: 'github' }, 'ubuntu-24.04'],
    [{ runner: 'ubicloud' }, 'ubicloud-standard-4'],
    [{ runner: 'self-hosted', labels: ['self-hosted', 'linux', 'x64'] }, ['self-hosted', 'linux', 'x64']],
    [{ runner: 'ubicloud', labels: ['ubicloud-standard-16'] }, 'ubicloud-standard-16'],
  ])('render as valid YAML with the runs-on of %j', async (raw, want) => {
    const stubs = await renderStubs(ciConfig.parse(raw));
    expect(stubs.map((s) => s.file)).toEqual(['gate.yml', 'images.yml', 'release.yml']);
    const seen = stubs.map(({ file, text }) => {
      const jobs = Object.values((parse(text) as Doc).jobs);
      return { file, placeholder: text.includes(RUNS_ON_PLACEHOLDER), jobs: jobs.length > 0, runsOn: [...new Set(jobs.map((job) => JSON.stringify(job['runs-on'])))] };
    });
    expect(seen).toEqual(stubs.map(({ file }) => ({ file, placeholder: false, jobs: true, runsOn: [JSON.stringify(want)] })));
  });

  it('every stub passes the local runner audit, so lw ci run can run it', async () => {
    const stubs = await renderStubs(ciConfig.parse({}));
    const findings = stubs.map(({ file, text }) => ({ file, findings: auditWorkflow(parseWorkflow(text, file), new Set(Object.keys(SHIMS))) }));
    expect(findings).toEqual(stubs.map(({ file }) => ({ file, findings: [] })));
  });

  it('gate.yml runs lw verify --no-test, lw test in 4 shards and a count check, each job past the step budget', async () => {
    const gate = (await renderStubs(ciConfig.parse({}))).find((s) => s.file === 'gate.yml');
    expect(gate?.text).not.toMatch(/__LW_[A-Z_]+__/);
    const doc = parse(gate?.text ?? '') as Gate;
    expect(Object.keys(doc.jobs)).toEqual(['verify', 'test', 'test-count']);
    for (const job of Object.values(doc.jobs)) expect(job['timeout-minutes']).toBe(45);
    expect(doc.jobs.verify?.steps.at(-1)?.run).toContain('npx lw verify --no-test');
    const test = doc.jobs.test;
    expect(test?.strategy).toEqual({ 'fail-fast': false, matrix: { shard: [1, 2, 3, 4] } });
    expect(test?.steps.find((s) => s.name === 'lw test')?.env).toEqual({ LW_TEST_INPUT: `\${{ inputs.lw_test_args || '["--all"]' }}`, LW_TEST_SHARD: '${{ matrix.shard }}/4' });
    for (const job of [test, doc.jobs['test-count']]) expect(job?.steps.map((s) => s.uses ?? s.name)).toContain('astral-sh/setup-uv@v6');
    expect(test?.steps.at(-2)).toMatchObject({ if: 'always()', run: 'cp .lw/test-runs/remote/record.json lw-test-record/record.json' });
    expect(test?.steps.at(-1)).toMatchObject({ if: 'always()', uses: 'actions/upload-artifact@v4', with: { name: 'lw-test-record-${{ matrix.shard }}', path: 'lw-test-record' } });
    const count = doc.jobs['test-count'];
    expect(count).toMatchObject({ needs: 'test', if: 'always()' });
    expect(count?.steps.find((s) => s.uses === 'actions/download-artifact@v4')?.with).toEqual({ pattern: 'lw-test-record-*', path: 'lw-test-records' });
    expect(count?.steps.at(-2)?.run).toContain('npx lw test --args-from-env');
    expect(count?.steps.at(-2)?.run).toContain('echo "$total" > lw-test-records/count.txt');
    expect(count?.steps.at(-1)).toMatchObject({ if: 'always()', uses: 'actions/upload-artifact@v4', with: { name: 'lw-test-record', path: 'lw-test-records', 'if-no-files-found': 'error' } });
  });

  it('keeps an actions dispatch from cancelling a push gate or another dispatch', async () => {
    const gate = (await renderStubs(ciConfig.parse({}))).find((s) => s.file === 'gate.yml');
    const doc = parse(gate?.text ?? '') as { concurrency: { group: string } };
    expect(doc.concurrency.group).toBe('gate-${{ github.event_name }}-${{ github.ref }}-${{ inputs.lw_dispatch_id }}');
  });

  it('names a dispatched run after its lw_dispatch_id, as the actions target finds it', async () => {
    const gate = (await renderStubs(ciConfig.parse({}))).find((s) => s.file === 'gate.yml');
    const doc = parse(gate?.text ?? '') as { 'run-name': string; on: { workflow_dispatch: { inputs: Record<string, unknown> } } };
    expect(Object.keys(doc.on.workflow_dispatch.inputs)).toEqual(['lw_test_args', 'lw_dispatch_id']);
    expect(doc['run-name']).toContain("format('gate lw test {0}', inputs.lw_dispatch_id)");
  });

  it('gate.yml takes the shard count from ci.testShards', async () => {
    const gate = (await renderStubs(ciConfig.parse({ testShards: 2 }))).find((s) => s.file === 'gate.yml');
    const doc = parse(gate?.text ?? '') as Gate;
    expect(doc.jobs.test?.strategy?.matrix.shard).toEqual([1, 2]);
    expect(doc.jobs.test?.steps.find((s) => s.name === 'lw test')?.env?.LW_TEST_SHARD).toBe('${{ matrix.shard }}/2');
  });

  it('the count check fails when the shard records do not add up to lw test --list --count', async () => {
    const gate = (await renderStubs(ciConfig.parse({}))).find((s) => s.file === 'gate.yml');
    const script = (parse(gate?.text ?? '') as Gate).jobs['test-count']?.steps.at(-2)?.run ?? '';
    const dir = mkdtempSync(join(tmpdir(), 'lw-ci-count-'));
    const record = (files: number): string => JSON.stringify({ plan: { files: Array.from({ length: files }, (_, i) => `f${i}`) } });
    for (const [shard, files] of [[1, 3], [2, 4]] as const) {
      mkdirSync(join(dir, 'lw-test-records', `lw-test-record-${shard}`), { recursive: true });
      writeFileSync(join(dir, 'lw-test-records', `lw-test-record-${shard}`, 'record.json'), `${record(files)}\n`);
    }
    mkdirSync(join(dir, 'bin'));
    const fakeNpx = (total: number): void => writeFileSync(join(dir, 'bin', 'npx'), `#!/usr/bin/env bash\necho ${total}\n`, { mode: 0o755 });
    const run = (): number =>
      spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, LW_TEST_INPUT: '["--all"]', PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}` } }).status ?? -1;
    fakeNpx(7);
    expect(run()).toBe(0);
    expect(readFileSync(join(dir, 'lw-test-records', 'count.txt'), 'utf8')).toBe('7\n');
    fakeNpx(8);
    expect(run()).toBe(1);
    expect(readFileSync(join(dir, 'lw-test-records', 'count.txt'), 'utf8')).toBe('8\n');
  });

  it('images.yml computes the stamp once in the stamp job and gives it to later jobs as outputs', async () => {
    const doc = parse((await stub('images.yml')).text) as Stamped;
    const stamp = doc.jobs.stamp;
    expect(stamp?.steps[0]).toEqual({ uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } });
    expect(stamp?.steps.at(-1)).toMatchObject({ id: 'stamp', run: expect.stringContaining('npx lw version --env > "$RUNNER_TEMP/stamp.env"') });
    expect(stamp?.steps.at(-1)?.run).toContain('cat "$RUNNER_TEMP/stamp.env" >> "$GITHUB_OUTPUT"');
    expect(stamp?.outputs).toEqual(STAMP_OUTPUTS);
    const computing = Object.entries(doc.jobs).filter(([, job]) => job.steps.some((s) => s.run?.includes('lw version')));
    expect(computing.map(([id]) => id)).toEqual(['stamp']);
    expect(doc.jobs.build?.env).toMatchObject(STAMP_ENV);
    expect([doc.jobs.build?.needs].flat()).toContain('stamp');
  });

  /** The docker calls and the GITHUB_OUTPUT of the `build and push` step of `images.yml`. */
  async function buildStep(): Promise<{ status: number | null; call: string; output: string }> {
    const doc = parse((await stub('images.yml')).text) as Stamped;
    const script = (doc.jobs.build?.steps.find((s) => s.name === 'build and push')?.run ?? '')
      .replaceAll('${{ github.repository }}', 'acme/App')
      .replaceAll('${{ matrix.app.name }}', 'api')
      .replaceAll('${{ matrix.app.path }}', 'apps/api');
    const bin = stubPath(['docker']);
    const out = join(bin.dir, 'output');
    const env = { ...bin.env, ...STAMP, RUNNER_TEMP: bin.dir, GITHUB_OUTPUT: out, DOCKER_STUB_LOG: join(bin.dir, 'docker.log'), DOCKER_STUB_DIGEST: DIGEST };
    const status = spawnSync('bash', ['-e', '-c', script], { cwd: bin.dir, env }).status;
    return { status, call: readFileSync(join(bin.dir, 'docker.log'), 'utf8'), output: readFileSync(out, 'utf8') };
  }

  it('images.yml tags each image with the release id, passes the stamp and the app folder as build args and sets the OCI labels', async () => {
    const { status, call, output } = await buildStep();
    expect(status).toBe(0);
    for (const arg of [
      `--file apps/api/Dockerfile`,
      `--build-arg LW_APP_PATH=apps/api`,
      `--build-arg LW_VERSION=${STAMP.LW_VERSION}`,
      `--build-arg LW_RELEASE=${STAMP.LW_RELEASE}`,
      `--build-arg LW_COMMIT=${STAMP.LW_COMMIT}`,
      `--build-arg LW_BUILT_AT=${STAMP.LW_BUILT_AT}`,
      `--label org.opencontainers.image.version=${STAMP.LW_VERSION}`,
      `--label org.opencontainers.image.revision=${STAMP.LW_COMMIT}`,
    ]) {
      expect(call).toContain(arg);
    }
    expect([...call.matchAll(/--tag (\S+)/g)].map((m) => m[1])).toEqual([`ghcr.io/acme/app/api:${STAMP.LW_RELEASE}`, 'ghcr.io/acme/app/api:buildcache']);
    expect(output.split('\n')[0]).toBe(`image=ghcr.io/acme/app/api@${DIGEST}`);
  });

  it('images.yml imports the layer cache of the last push and exports it inline under a tag that lw ci prune keeps', async () => {
    const { call } = await buildStep();
    expect(call).toContain('--cache-from type=registry,ref=ghcr.io/acme/app/api:buildcache');
    expect(call).toContain('--cache-to type=inline');
    expect('buildcache').not.toMatch(new RegExp(ciConfig.parse({}).registry.buildTag));
  });

  it('images.yml builds the matrix of the apps with an image', async () => {
    const apps = [
      { name: 'admin', runtime: 'python' as const, path: 'apps/admin' },
      { name: 'api', runtime: 'node' as const, path: 'apps/api' },
    ];
    const images = (await renderStubs(ciConfig.parse({}), undefined, apps)).find((s) => s.file === 'images.yml');
    const doc = parse(images?.text ?? '') as { jobs: { build: { strategy: { matrix: unknown } } } };
    expect(doc.jobs.build.strategy.matrix).toEqual({ app: [{ name: 'admin', path: 'apps/admin' }, { name: 'api', path: 'apps/api' }] });
    expect(imageApps(resolveApps({}))).toEqual(DEFAULT_IMAGE_APPS);
    expect(DEFAULT_IMAGE_APPS.map((a) => a.name)).toEqual(['api', 'ai']);
  });

  it('writes the image stub of its runtime to the folder of each app, the Python module of a Python app filled in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-ci-docker-'));
    const apps = [
      { name: 'api', runtime: 'node' as const, path: 'apps/api' },
      { name: 'acme-admin', runtime: 'python' as const, path: 'apps/admin' },
    ];
    expect(await writeDockerfiles(dir, apps)).toEqual([
      { file: 'apps/api/Dockerfile', state: 'written' },
      { file: 'apps/admin/Dockerfile', state: 'written' },
      { file: DOCKERIGNORE_STUB, state: 'written' },
    ]);
    for (const file of ['apps/api/Dockerfile', 'apps/admin/Dockerfile']) {
      const text = readFileSync(join(dir, file), 'utf8');
      for (const name of [...Object.keys(STAMP), 'LW_APP_PATH']) {
        expect(text).toMatch(new RegExp(`^ARG ${name}$`, 'm'));
        expect(text).toMatch(new RegExp(`^ENV .*\\b${name}=\\$${name}\\b`, 'm'));
      }
    }
    expect(readFileSync(join(dir, 'apps/admin/Dockerfile'), 'utf8')).toMatch(/^CMD \["python", "-m", "acme_admin"\]$/m);
    expect(await writeDockerfiles(dir, apps, { check: true })).toEqual([
      { file: 'apps/api/Dockerfile', state: 'same' },
      { file: 'apps/admin/Dockerfile', state: 'same' },
      { file: DOCKERIGNORE_STUB, state: 'same' },
    ]);
  });

  it('finds the Dockerfile that lw new copies to apps/api the same as the image stub of a node app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-ci-docker-'));
    mkdirSync(join(dir, 'apps', 'api'), { recursive: true });
    copyFileSync(join(STUBS_DIR, '..', '..', DOCKERFILE_STUB), join(dir, DOCKERFILE_STUB));
    copyFileSync(join(STUBS_DIR, '..', '..', DOCKERIGNORE_STUB), join(dir, DOCKERIGNORE_STUB));
    expect(await writeDockerfiles(dir, [{ name: 'api', runtime: 'node', path: 'apps/api' }], { check: true })).toEqual([
      { file: DOCKERFILE_STUB, state: 'same' },
      { file: DOCKERIGNORE_STUB, state: 'same' },
    ]);
  });

  it.each([
    ['npm run', { prepare: 'npm run gen', gen: 'echo gen' }, ['gen', 'prepare']],
    ['npm run-script in quotes', { postinstall: 'sh -c "npm run-script gen"', gen: 'echo gen' }, ['gen', 'postinstall']],
    ['pnpm run and yarn run', { preinstall: 'pnpm run a&&yarn run b', a: 'echo a', b: 'echo b' }, ['a', 'b', 'preinstall']],
    ['npm-run-all with a wildcard', { prepare: 'npm-run-all clean "gen:*"', clean: 'echo clean', 'gen:db': 'echo db', 'gen:api': 'echo api' }, ['clean', 'gen:api', 'gen:db', 'prepare']],
    ['run-p with a leading wildcard', { prepare: 'run-p *:gen', 'db:gen': 'echo db' }, ['db:gen', 'lint', 'prepare']],
    ['a chain with pre and post forms', { prepare: 'npm run a', a: 'npm run b', prea: 'npm run c', postb: 'echo b', b: 'echo b', c: 'echo c' }, ['a', 'b', 'c', 'postb', 'prea', 'prepare']],
    ['a call in a circle', { prepare: 'npm run a', a: 'npm run prepare' }, ['a', 'prepare']],
    ['the other scripts that npm ci runs at the root', { prepublish: 'npm run gen', gen: 'echo gen', dependencies: 'echo installed', prepublishOnly: 'echo publish' }, ['dependencies', 'gen', 'prepublish']],
    ['a shell test, which names no script', { prepare: '[ -d .git ] && ! husky || true' }, ['prepare']],
  ])('keeps the scripts that an install script calls: %s', async (_name, scripts, kept) => {
    expect(await reducedScripts({ scripts: { ...scripts, lint: 'eslint .' } })).toEqual(kept);
  });

  it('keeps a script that an install script of another workspace calls', async () => {
    expect(await reducedScripts({ scripts: { gen: 'echo gen', lint: 'eslint .' } }, { scripts: { prepare: 'npm run gen --workspace apps/api' } })).toEqual(['gen']);
  });

  it('keeps the installed packages, the lw state and every env file but the example out of the build context', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-ci-docker-'));
    await writeDockerfiles(dir, [{ name: 'api', runtime: 'node', path: 'apps/api' }]);
    const rules = readFileSync(join(dir, DOCKERIGNORE_STUB), 'utf8')
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));
    expect(rules).toEqual(['**/node_modules', '**/.venv', '**/__pycache__', '.git', '.lw', '.env', '.env.*', '**/.env', '**/.env.*', '!**/.env.example']);
  });

  it('writes no ignore file for a project with no image app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-ci-docker-'));
    expect(await writeDockerfiles(dir, [])).toEqual([]);
  });

  it('release.yml creates the release with the changelog section of the tag as its notes', async () => {
    const doc = parse((await stub('release.yml')).text) as Stamped;
    const steps = doc.jobs.release?.steps ?? [];
    expect(steps.at(-1)?.run).toBe('gh release create "$TAG" --title "$TAG" --notes-file "$RUNNER_TEMP/release-notes.md" --verify-tag');
    expect(doc.jobs.gate?.steps.at(-1)?.run).toBe('npx lw verify --all');
    const script = steps.find((s) => s.name === 'release notes')?.run ?? '';
    const dir = mkdtempSync(join(tmpdir(), 'lw-ci-release-'));
    const section = '### Features\n- telegram: add the /version command (b2c3d4e)\n';
    writeFileSync(join(dir, 'CHANGELOG.md'), `# Changelog\n\n## 1.5.0 (2026-11-20)\n\n${section}\n## 1.4.0 (2026-11-01)\n\n### Fixes\n- client: keep the locale (c3d4e5f)\n`);
    const notes = (tag: string) => spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, TAG: tag, RUNNER_TEMP: dir }, encoding: 'utf8' });
    expect(notes('v1.5.0').status).toBe(0);
    expect(readFileSync(join(dir, 'release-notes.md'), 'utf8')).toBe(`\n${section}\n`);
    const missing = notes('v1.6.0');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toBe('CHANGELOG.md has no section for 1.6.0\n');
  });

  it('self-hosted without labels has no runs-on', () => {
    expect(() => runsOn({ runner: 'self-hosted', labels: [] })).toThrow(/ci.labels/);
  });

  it('writes missing files, keeps a changed file, and --force or --check act on it', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'lw-ci-stubs-')), '.github', 'workflows');
    const cfg = ciConfig.parse({ runner: 'ubicloud' });
    expect(await writeStubs(cfg, { dir, check: true })).toEqual([
      { file: 'gate.yml', state: 'missing' },
      { file: 'images.yml', state: 'missing' },
      { file: 'release.yml', state: 'missing' },
    ]);
    expect((await writeStubs(cfg, { dir })).map((s) => s.state)).toEqual(['written', 'written', 'written']);
    expect(readFileSync(join(dir, 'gate.yml'), 'utf8')).toContain('runs-on: ubicloud-standard-4');
    writeFileSync(join(dir, 'gate.yml'), '# changed by the project\n');
    expect((await writeStubs(cfg, { dir })).map((s) => s.state)).toEqual(['kept', 'same', 'same']);
    expect((await writeStubs(cfg, { dir, check: true }))[0]).toEqual({ file: 'gate.yml', state: 'differs' });
    expect((await writeStubs(cfg, { dir, force: true }))[0]).toEqual({ file: 'gate.yml', state: 'written' });
  });
});

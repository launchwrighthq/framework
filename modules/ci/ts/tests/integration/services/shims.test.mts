// The docker and terraform shims on stub binaries in a real child process.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWorkflow, type RunOptions, runWorkflow } from '../../../src/index.mts';
import { sink, stubPath, tempRepo } from '../../support/repo.mts';

const DIGEST = `sha256:${'d'.repeat(64)}`;
const GITHUB = { repository: 'acme/demo', ref: 'refs/heads/main', ref_name: 'main', event_name: 'push', sha: 'abc123', actor: 'local' };

function options(env: NodeJS.ProcessEnv, extra: Partial<RunOptions> = {}): RunOptions & { lines: string[] } {
  const out = sink();
  return { projectRoot: tempRepo().root, github: GITHUB, env, log: out.write, lines: out.lines, ...extra };
}

const BUILD = [
  'jobs:',
  '  image:',
  '    runs-on: x',
  '    outputs:',
  '      digest: ${{ steps.build.outputs.digest }}',
  '    steps:',
  '      - uses: docker/setup-buildx-action@v3',
  '      - id: build',
  '        uses: docker/build-push-action@v6',
  '        with:',
  '          context: .',
  '          file: Dockerfile',
  '          push: true',
  '          platforms: linux/amd64',
  '          tags: |',
  '            ghcr.io/acme/app:${{ github.sha }}',
  '            ghcr.io/acme/app:live',
  '          cache-from: type=gha',
  '          build-args: VERSION=${{ github.sha }}',
  '      - run: echo "built ${{ steps.build.outputs.digest }}"',
].join('\n');

describe('docker/build-push-action', () => {
  it('runs docker buildx build with the step inputs and gives the pushed digest as an output', async () => {
    const bin = stubPath(['docker']);
    const log = join(bin.dir, 'docker.log');
    const opts = options({ ...bin.env, DOCKER_STUB_LOG: log, DOCKER_STUB_DIGEST: DIGEST });
    const report = await runWorkflow(parseWorkflow(BUILD, 'images.yml'), opts);
    expect(report.jobs.image).toMatchObject({ result: 'success', outputs: { digest: DIGEST } });
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    expect(calls[0]).toBe('buildx version');
    expect(calls[1]).toMatch(
      /^buildx build --metadata-file \S+ --file Dockerfile --platform linux\/amd64 --push --tag ghcr\.io\/acme\/app:abc123 --tag ghcr\.io\/acme\/app:live --build-arg VERSION=abc123 \.$/,
    );
    expect(opts.lines).toContain('  --cache-from type=gha: no Actions cache on this machine, the build runs without it');
    expect(opts.lines).toContain(`     built ${DIGEST}`);
  });

  it('fails the step when a pushed build reports no digest', async () => {
    const bin = stubPath(['docker']);
    const opts = options({ ...bin.env, DOCKER_STUB_LOG: join(bin.dir, 'docker.log'), DOCKER_STUB_DIGEST: '' });
    const report = await runWorkflow(parseWorkflow(BUILD, 'images.yml'), opts);
    expect(report.jobs.image?.result).toBe('failure');
    expect(opts.lines).toContain('  !! docker/build-push-action: buildx reported no containerimage.digest for a pushed build');
  });
});

describe('hashicorp/setup-terraform', () => {
  const workflow = (version: string, wrapper = 'false'): string =>
    ['jobs:', '  infra:', '    runs-on: x', '    steps:', '      - uses: hashicorp/setup-terraform@v3', '        with:', `          terraform_version: ${version}`, `          terraform_wrapper: ${wrapper}`].join('\n');

  it('passes when this machine runs the pinned terraform version', async () => {
    const bin = stubPath(['terraform'], { TF_STUB_VERSION: '1.14.3' });
    const opts = options(bin.env);
    const report = await runWorkflow(parseWorkflow(workflow('1.14.3'), 'infra.yml'), opts);
    expect(report.ok).toBe(true);
    expect(opts.lines).toContain('  setup-terraform: 1.14.3');
  });

  it('fails the step when this machine runs another terraform version', async () => {
    const bin = stubPath(['terraform'], { TF_STUB_VERSION: '1.13.0' });
    const opts = options(bin.env);
    const report = await runWorkflow(parseWorkflow(workflow('1.14.3'), 'infra.yml'), opts);
    expect(report.ok).toBe(false);
    expect(opts.lines).toContain('  !! hashicorp/setup-terraform: terraform 1.14.3 required, this machine has 1.13.0');
  });

  it('refuses the terraform wrapper, which the runner does not emulate', async () => {
    const bin = stubPath(['terraform'], { TF_STUB_VERSION: '1.14.3' });
    const opts = options(bin.env);
    const report = await runWorkflow(parseWorkflow(workflow('1.14.3', 'true'), 'infra.yml'), opts);
    expect(report.ok).toBe(false);
    expect(opts.lines).toContain('  !! hashicorp/setup-terraform: the wrapper is not emulated here; set terraform_wrapper: false');
  });
});

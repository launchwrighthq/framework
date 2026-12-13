// The version check of the deps step of tools/repo/gate.sh, on a temp copy of the framework
// layout.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFrameworkVersion, frameworkPatterns, OBSERVE_VERSION_SOURCE } from '../../../repo/check-version.mts';
import { ROOT } from '../../../repo/framework-config.mts';
import { frameworkFiles, frameworkRepo } from './support/framework-repo.mts';

/** The command of the deps step, run on `root`. */
function depsCheck(root: string): { status: number | null; stdout: string } {
  const result = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'tools', 'repo', 'check-version.mts'), '--root', root], { cwd: ROOT, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout };
}

describe('tools/repo/check-version.mts', () => {
  it('passes when every framework copy holds VERSION and every stamped manifest and pyproject holds 0.0.0', async () => {
    const repo = await frameworkRepo(frameworkFiles('0.3.0'));
    const report = checkFrameworkVersion(repo.root);
    expect(report.findings).toEqual([]);
    expect(depsCheck(repo.root)).toEqual({ status: 0, stdout: `version 0.3.0: ${report.copies.length} copies agree\n` });
  });

  it('fails the deps step when the CLI package.json holds another version', async () => {
    const repo = await frameworkRepo({ ...frameworkFiles('0.3.0'), 'cli/package.json': '{ "name": "@demo/cli", "version": "0.2.9" }\n' });
    const run = depsCheck(repo.root);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('cli/package.json release.version.copy holds version 0.2.9; VERSION holds 0.3.0\n');
  });

  it('fails the deps step when a manifest that the pack stamps holds a release version', async () => {
    const repo = await frameworkRepo({ ...frameworkFiles('0.3.0'), 'modules/http/ts/package.json': '{ "name": "@demo/http", "version": "0.3.0" }\n' });
    const run = depsCheck(repo.root);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('modules/http/ts/package.json release.version.copy holds version 0.3.0; it must hold 0.0.0, because the pack writes the release version\n');
  });

  it('fails the deps step when a pyproject holds a release version', async () => {
    const repo = await frameworkRepo({ ...frameworkFiles('0.3.0'), 'modules/kernel/py/pyproject.toml': '[project]\nname = "demo-kernel"\nversion = "0.3.0"\n' });
    const run = depsCheck(repo.root);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('modules/kernel/py/pyproject.toml release.version.copy holds version 0.3.0; it must hold 0.0.0, because the pack writes the release version\n');
  });

  it('fails the deps step when the observe version module holds another version', async () => {
    const repo = await frameworkRepo({ ...frameworkFiles('0.3.0'), [OBSERVE_VERSION_SOURCE]: 'PACKAGE_VERSION = "0.2.9"\n' });
    const run = depsCheck(repo.root);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe(`${OBSERVE_VERSION_SOURCE} release.version.copy holds version 0.2.9; VERSION holds 0.3.0\n`);
  });

  it('checks the listed manifests and the observe version module only, and leaves the playground out', async () => {
    const repo = await frameworkRepo(frameworkFiles('0.3.0'));
    expect(frameworkPatterns(repo.root)).toEqual(['cli', 'modules/*/ts', 'tools', 'modules/*/py']);
    expect(checkFrameworkVersion(repo.root).copies.map((c) => c.file)).toEqual(['cli/package.json', OBSERVE_VERSION_SOURCE]);
  });

  it('accepts tag v0.1.0 from before the VERSION file', async () => {
    const repo = await frameworkRepo(frameworkFiles('0.1.0', false));
    repo.git('tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    repo.commit('chore: add VERSION', { VERSION: '0.1.0\n' });
    expect(checkFrameworkVersion(repo.root).findings).toEqual([]);
  });
});

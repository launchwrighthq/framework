// `pnpm lw-release` on a temp copy of the framework layout: the framework
// layout of the changelogs, the framework copies and the gate as the verify command.
import { describe, expect, it } from 'vitest';
import { OBSERVE_VERSION_SOURCE } from '../../../repo/check-version.mts';
import { FRAMEWORK_HARNESS } from '../../../repo/framework-config.mts';
import { frameworkRelease } from '../../../repo/release.mts';
import { frameworkFiles, frameworkRepo } from './support/framework-repo.mts';

const NOW = new Date('2026-11-20T10:00:00Z');

async function releasedRepo(): Promise<{ read: (file: string) => string; sha: (n: number) => string; commands: string[]; code: number; git: (...args: string[]) => string }> {
  const repo = await frameworkRepo(frameworkFiles('0.1.0'));
  repo.commit('feat(kernel): add the stamp section', { 'modules/kernel/ts/stamp.mts': 'export {};\n' });
  repo.commit('fix: keep the gate order', { 'gate.txt': 'deps\n' });
  const sha = (n: number): string => repo.git('rev-parse', '--short=7', `HEAD~${n}`);
  const commands: string[] = [];
  const lines: string[] = [];
  const code = frameworkRelease(['minor'], { root: repo.root, base: 'main', now: NOW, run: (command) => (commands.push(command), 0), out: (l) => lines.push(l), err: (l) => lines.push(l) });
  return { read: repo.read, sha, commands, code, git: repo.git };
}

describe('frameworkRelease', () => {
  it('writes a module commit to the changelog of its module', async () => {
    const r = await releasedRepo();
    expect(r.code).toBe(0);
    expect(r.read('modules/kernel/CHANGELOG.md')).toBe(`# Changelog of \`kernel\`\n\n## 0.2.0 (2026-11-20)\n\n### Features\n- add the stamp section (${r.sha(2)})\n`);
  });

  it('writes the other commits and the module table to the root changelog', async () => {
    const r = await releasedRepo();
    const root = r.read('CHANGELOG.md');
    expect(root).toContain(`### Fixes\n- keep the gate order (${r.sha(1)})\n`);
    expect(root).toContain('| `kernel` | 0.2.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |');
    expect(root).not.toContain('add the stamp section');
  });

  it('moves the framework copies and leaves the stamped manifests, the pyproject files and the playground copy alone', async () => {
    const r = await releasedRepo();
    expect(r.read('VERSION')).toBe('0.2.0\n');
    expect(JSON.parse(r.read('cli/package.json')).version).toBe('0.2.0');
    expect(r.read(OBSERVE_VERSION_SOURCE)).toContain('PACKAGE_VERSION = "0.2.0"');
    expect(r.read('modules/kernel/py/pyproject.toml')).toContain('version = "0.0.0"');
    expect(r.read('pyproject.toml')).toContain('version = "0.0.0"');
    expect(JSON.parse(r.read('modules/http/ts/package.json')).version).toBe('0.0.0');
    expect(r.read('playground/apps/ai/pyproject.toml')).toContain('version = "0.1.0"');
  });

  it('commits VERSION, the changelogs and the version copies only', async () => {
    const r = await releasedRepo();
    expect(r.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['CHANGELOG.md', 'VERSION', 'cli/package.json', 'modules/kernel/CHANGELOG.md', OBSERVE_VERSION_SOURCE]);
  });

  it('runs no uv lock and the framework gate as the verify command, then tags', async () => {
    const r = await releasedRepo();
    expect(r.commands).toEqual([FRAMEWORK_HARNESS.gateCommand]);
    expect(r.git('describe', '--exact-match', 'HEAD')).toBe('v0.2.0');
  });

  it('refuses an unknown option with exit code 2', async () => {
    const repo = await frameworkRepo(frameworkFiles('0.1.0'));
    const errors: string[] = [];
    expect(frameworkRelease(['--force'], { root: repo.root, base: 'main', now: NOW, out: () => undefined, err: (l) => errors.push(l) })).toBe(2);
    expect(errors).toEqual(['lw-release: release.usage: unknown option --force; usage: pnpm lw-release [patch|minor|major|<X.Y.Z>] [--push] [--dry-run]']);
  });
});

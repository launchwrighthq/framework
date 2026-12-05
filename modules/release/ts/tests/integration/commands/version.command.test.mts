import { execFileSync } from 'node:child_process';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { versionCommand } from '../../../src/index.mts';
import { repo, sink } from '../../support/repo.mts';

const now = new Date('2026-11-20T10:31:07Z');

async function run(cwd: string, args: string[], ci: boolean): Promise<{ code: number; out: string[]; err: string[] }> {
  const out = sink();
  const err = sink();
  const code = await versionCommand.run(args, { cwd, out: out.write, err: err.write, env: ci ? { CI: 'true' } : {}, now });
  return { code, out: out.lines, err: err.lines };
}

describe('lw version', () => {
  it('gives release 3-<sha7> as JSON in a repository with 3 commits', async () => {
    const r = await repo('1.4.0');
    r.commit('feat: two');
    r.commit('fix: three');
    const head = r.git('rev-parse', 'HEAD');
    const result = await run(r.root, ['--json'], true);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0] as string)).toEqual({ version: '1.4.0', release: `3-${head.slice(0, 7)}`, commit: head, builtAt: '2026-11-20T10:31:07Z' });
  });

  it('prints the stamp as text and as LW_ lines for GITHUB_ENV', async () => {
    const r = await repo('1.4.0');
    const head = r.git('rev-parse', 'HEAD');
    expect((await run(r.root, [], false)).out).toEqual(['version  1.4.0', `release  1-${head.slice(0, 7)}`, `commit   ${head}`, 'built    2026-11-20T10:31:07Z']);
    expect((await run(r.root, ['--env'], true)).out).toEqual(['LW_VERSION=1.4.0', `LW_RELEASE=1-${head.slice(0, 7)}`, `LW_COMMIT=${head}`, 'LW_BUILT_AT=2026-11-20T10:31:07Z']);
  });

  it('refuses a shallow clone with CI=true', async () => {
    const r = await repo('1.4.0');
    r.commit('feat: two');
    const clone = await tmpDir();
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${r.root}`, clone]);
    const result = await run(clone, ['--json'], true);
    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(/^version: release\.stamp\.shallow: /);
  });

  it('refuses an unknown option with the usage', async () => {
    expect(await run('/', ['--yaml'], false)).toEqual({ code: 2, out: [], err: ['usage: lw version [--env | --json]'] });
  });
});

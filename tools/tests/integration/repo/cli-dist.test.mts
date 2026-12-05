// tools/repo/cli-dist.sh on a temp repository whose CLI build appends one line to builds.log per
// run, so the log counts the builds.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { frameworkRepo } from './support/framework-repo.mts';

const BUILD = 'mkdir -p dist && echo built > dist/main.mjs && echo build >> ../builds.log';

async function cliRepo(): Promise<Awaited<ReturnType<typeof frameworkRepo>>> {
  return frameworkRepo({
    'cli/package.json': `${JSON.stringify({ name: '@demo/cli', private: true, scripts: { build: BUILD } }, null, 2)}\n`,
    'cli/src/bin.mts': 'export {};\n',
    'modules/http/module.toml': 'name = "http"\n',
    'modules/http/ts/src/index.mts': 'export const a = 1;\n',
    'modules/http/ts/tests/unit/index.test.mts': '// a test\n',
    '.gitignore': 'dist/\nnode_modules/\nbuilds.log\n',
  });
}

function cliDist(root: string): { status: number | null; out: string } {
  const result = spawnSync('bash', [join(ROOT, 'tools', 'repo', 'cli-dist.sh'), '--root', root], { encoding: 'utf8' });
  return { status: result.status, out: result.stdout + result.stderr };
}

const builds = (root: string): number => (existsSync(join(root, 'builds.log')) ? readFileSync(join(root, 'builds.log'), 'utf8').trim().split('\n').length : 0);

describe('tools/repo/cli-dist.sh', () => {
  it('builds once and reuses cli/dist while the CLI sources stay the same', async () => {
    const repo = await cliRepo();
    expect(cliDist(repo.root).status).toBe(0);
    const again = cliDist(repo.root);
    expect(again.status, again.out).toBe(0);
    expect(again.out).toContain('cli/dist matches the CLI sources');
    expect(builds(repo.root)).toBe(1);
  });

  it('builds again after a change to a module source file, and not after a module test change', async () => {
    const repo = await cliRepo();
    cliDist(repo.root);
    repo.write({ 'modules/http/ts/tests/unit/index.test.mts': '// another test\n' });
    cliDist(repo.root);
    expect(builds(repo.root)).toBe(1);
    repo.write({ 'modules/http/ts/src/index.mts': 'export const a = 2;\n' });
    cliDist(repo.root);
    expect(builds(repo.root)).toBe(2);
  });

  it('builds again when the workspace lost cli/dist', async () => {
    const repo = await cliRepo();
    cliDist(repo.root);
    rmSync(join(repo.root, 'cli', 'dist'), { recursive: true });
    expect(cliDist(repo.root).status).toBe(0);
    expect(builds(repo.root)).toBe(2);
  });
});

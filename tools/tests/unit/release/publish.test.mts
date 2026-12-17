// The publish of a framework tag from a workstation or the workflow.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { OIDC_VARIABLE, publish, publishArgs, type PublishOptions, type Run, tagRequirements } from '../../../release/publish.mts';

const TAG = 'v1.2.3';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

interface Call {
  cmd: string;
  args: readonly string[];
  env: Record<string, string>;
}

let root: string;
let calls: Call[];
let lines: string[];
/** The answers of the fake programs: the first key that the call line starts with. */
let answers: Record<string, Run>;

beforeEach(async () => {
  root = await tmpDir();
  writeFileSync(join(root, 'VERSION'), '1.2.3\n');
  for (const [m, name] of [
    ['queue', 'launchwright-queue'],
    ['kernel', 'launchwright-kernel'],
  ]) {
    mkdirSync(join(root, 'modules', m as string, 'py'), { recursive: true });
    writeFileSync(join(root, 'modules', m as string, 'py', 'pyproject.toml'), `[project]\nname = "${name}"\n`);
  }
  mkdirSync(join(root, 'modules', 'ui', 'ts'), { recursive: true });
  mkdirSync(join(root, 'dist', 'release', 'tarballs'), { recursive: true });
  mkdirSync(join(root, 'dist', 'release', 'wheels'), { recursive: true });
  writeFileSync(join(root, 'dist', 'release', 'tarballs', 'a.tgz'), '');
  writeFileSync(join(root, 'dist', 'release', 'tarballs', 'b.tgz'), '');
  writeFileSync(join(root, 'dist', 'release', 'wheels', 'launchwright_kernel-1.2.3-py3-none-any.whl'), '');
  calls = [];
  lines = [];
  answers = {
    'git rev-parse HEAD': { status: 0, stdout: `${HEAD}\n` },
    [`git rev-parse ${TAG}^{commit}`]: { status: 0, stdout: `${HEAD}\n` },
    'git status': { status: 0, stdout: '' },
    'git ls-remote': { status: 0, stdout: `${HEAD}\trefs/tags/${TAG}\n` },
    'gh auth token': { status: 0, stdout: 'gh-token-value\n' },
    [`tar -xzOf ${join(root, 'dist/release/tarballs/a.tgz')}`]: { status: 0, stdout: JSON.stringify({ name: '@launchwrighthq/a', version: '1.2.3' }) },
    [`tar -xzOf ${join(root, 'dist/release/tarballs/b.tgz')}`]: { status: 0, stdout: JSON.stringify({ name: '@launchwrighthq/b', version: '1.2.3' }) },
    'npm view @launchwrighthq/a@1.2.3': { status: 1, stdout: '' },
    'npm view @launchwrighthq/b@1.2.3': { status: 0, stdout: '1.2.3\n' },
    'gh release view': { status: 1, stdout: '' },
  };
});

function options(over: Partial<PublishOptions> = {}): PublishOptions {
  return {
    tag: TAG,
    gate: true,
    dryRun: false,
    root,
    env: {},
    out: (line) => lines.push(line),
    run: (cmd, args, opts = {}) => {
      calls.push({ cmd, args, env: opts.env ?? {} });
      const line = [cmd, ...args].join(' ');
      const key = Object.keys(answers).find((k) => line.startsWith(k));
      return key === undefined ? { status: 0, stdout: '' } : (answers[key] as Run);
    },
    ...over,
  };
}

const named = (cmd: string, first: string): Call[] => calls.filter((c) => c.cmd === cmd && c.args[0] === first);

describe('publishArgs', () => {
  it('reads the tag and the two options', () => {
    expect(publishArgs([TAG])).toEqual({ tag: TAG, gate: true, dryRun: false, packOnly: false });
    expect(publishArgs(['--no-gate', TAG, '--dry-run', '--pack-only'])).toEqual({ tag: TAG, gate: false, dryRun: true, packOnly: true });
  });

  it('refuses a missing or malformed tag and an unknown option', () => {
    expect(() => publishArgs([])).toThrow('usage: pnpm lw-publish');
    expect(() => publishArgs(['1.2.3'])).toThrow('usage: pnpm lw-publish');
    expect(() => publishArgs([TAG, '--force'])).toThrow('unknown option --force');
  });
});

describe('tagRequirements', () => {
  it('pins each Python package of the modules to the tag as a uv git dependency, in module order', () => {
    expect(tagRequirements(root, TAG)).toBe(
      [
        `launchwright-kernel @ git+https://github.com/launchwrighthq/framework@${TAG}#subdirectory=modules/kernel/py`,
        `launchwright-queue @ git+https://github.com/launchwrighthq/framework@${TAG}#subdirectory=modules/queue/py`,
        '',
      ].join('\n'),
    );
  });
});

describe('publish', () => {
  it('runs the gate, publishes each version the registry lacks, and makes the release with the wheels and notes', () => {
    publish(options());
    expect(named('sh', '-c')).toHaveLength(1);
    const published = named('npm', 'publish');
    expect(published.map((c) => c.args[1])).toEqual([join(root, 'dist/release/tarballs/a.tgz')]);
    expect(lines).toContain('skip @launchwrighthq/b@1.2.3: the registry holds it');
    const [release] = named('gh', 'release').filter((c) => c.args[1] === 'create');
    expect(release?.args).toEqual(
      expect.arrayContaining([
        TAG,
        join(root, 'dist/release/wheels/launchwright_kernel-1.2.3-py3-none-any.whl'),
        join(root, 'dist/release/tarballs/a.tgz'),
        join(root, 'dist/release/tarballs/b.tgz'),
        join(root, 'dist/release/SHA256SUMS'),
        '--notes-file',
        '--verify-tag',
      ]),
    );
    // Each attached file has a line in the sha256sum format; the test files are empty.
    const empty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    expect(readFileSync(join(root, 'dist/release/SHA256SUMS'), 'utf8')).toBe(`${empty}  launchwright_kernel-1.2.3-py3-none-any.whl\n${empty}  a.tgz\n${empty}  b.tgz\n`);
    const notes = calls.find((c) => c.args.some((a) => a.endsWith('tools/release/notes.mts')));
    expect(notes?.args).toEqual(expect.arrayContaining([TAG, '--out']));
    expect(lines.at(-1)).toBe(`published ${TAG}`);
  });

  it('publishes to npmjs.com with public access and the npm login of the machine', () => {
    publish(options());
    expect(named('npm', 'whoami')[0]?.args).toEqual(['whoami', '--registry', 'https://registry.npmjs.org/']);
    expect(named('npm', 'publish')[0]?.args).toEqual(['publish', join(root, 'dist/release/tarballs/a.tgz'), '--registry', 'https://registry.npmjs.org/', '--access', 'public']);
    expect(named('npm', 'publish')[0]?.env).toEqual({});
  });

  it('publishes a version that npm view answers with no output', () => {
    answers['npm view @launchwrighthq/b@1.2.3'] = { status: 0, stdout: '' };
    publish(options());
    expect(named('npm', 'publish')).toHaveLength(2);
  });

  it('refuses to publish when npm has no login', () => {
    answers['npm whoami'] = { status: 1, stdout: '' };
    expect(() => publish(options())).toThrow('npm has no login for https://registry.npmjs.org/');
    expect(named('npm', 'publish')).toEqual([]);
  });

  it('publishes with no npm login in a job that has an OIDC token', () => {
    // npm trades the OIDC token for a publish token at each publish, so whoami fails in the job.
    answers['npm whoami'] = { status: 1, stdout: '' };
    publish(options({ env: { [OIDC_VARIABLE]: 'https://token.actions.test/' } }));
    expect(named('npm', 'whoami')).toEqual([]);
    expect(named('npm', 'publish')).toHaveLength(1);
  });

  it('gives the GitHub token to gh in the environment and never on the command line', () => {
    publish(options());
    expect(named('gh', 'release').find((c) => c.args[1] === 'create')?.env).toMatchObject({ GH_TOKEN: 'gh-token-value' });
    expect(calls.flatMap((c) => c.args).some((a) => a.includes('gh-token-value'))).toBe(false);
  });

  it('takes GH_TOKEN of the environment before the gh login', () => {
    publish(options({ env: { GH_TOKEN: 'env-token' } }));
    expect(named('gh', 'auth')).toEqual([]);
    expect(named('gh', 'release').find((c) => c.args[1] === 'create')?.env).toMatchObject({ GH_TOKEN: 'env-token' });
  });

  it('runs no gate with --no-gate and publishes nothing with --dry-run', () => {
    answers['npm whoami'] = { status: 1, stdout: '' };
    publish(options({ gate: false, dryRun: true }));
    expect(named('sh', '-c')).toEqual([]);
    expect(named('npm', 'publish')).toEqual([]);
    expect(named('gh', 'release').filter((c) => c.args[1] === 'create')).toEqual([]);
    expect(lines).toEqual(expect.arrayContaining(['would publish @launchwrighthq/a@1.2.3', `would create the GitHub release ${TAG} with 1 wheels and 2 npm tarballs`, `checked ${TAG}`]));
  });

  it('keeps an existing GitHub release', () => {
    answers['gh release view'] = { status: 0, stdout: '' };
    publish(options());
    expect(named('gh', 'release').filter((c) => c.args[1] === 'create')).toEqual([]);
    expect(lines).toContain(`skip the GitHub release: ${TAG} exists`);
  });

  it('refuses a tag that does not name VERSION, a checkout that is not the tag, and a tag that origin lacks', () => {
    expect(() => publish(options({ tag: 'v9.9.9' }))).toThrow('tag v9.9.9 does not name VERSION 1.2.3');
    answers['git rev-parse HEAD'] = { status: 0, stdout: 'ffffffffffffffffffffffffffffffffffffffff\n' };
    expect(() => publish(options())).toThrow(`the checkout is ffffffff, not ${TAG}`);
    answers['git rev-parse HEAD'] = { status: 0, stdout: `${HEAD}\n` };
    answers['git ls-remote'] = { status: 0, stdout: '' };
    expect(() => publish(options())).toThrow(`origin has no tag ${TAG}`);
    expect(named('npm', 'publish')).toEqual([]);
  });

  it('refuses a tag whose commit is not in the history of origin/main', () => {
    // git merge-base --is-ancestor exits 1 when the first commit is no ancestor of the second.
    answers['git merge-base'] = { status: 1, stdout: '' };
    expect(() => publish(options())).toThrow(`tag ${TAG} is not on origin/main; tag a commit of main`);
    expect(named('git', 'fetch')[0]?.args).toEqual(['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
    expect(named('git', 'merge-base')[0]?.args).toEqual(['merge-base', '--is-ancestor', `${TAG}^{commit}`, 'refs/remotes/origin/main']);
    expect(named('sh', '-c')).toEqual([]);
    expect(named('npm', 'publish')).toEqual([]);
  });

  it('stops when git cannot answer the ancestor check', () => {
    answers['git merge-base'] = { status: 128, stdout: '' };
    expect(() => publish(options())).toThrow(`git merge-base --is-ancestor ${TAG} refs/remotes/origin/main exited with 128`);
    expect(named('npm', 'publish')).toEqual([]);
  });

  it('resolves the tag with uv and gives uv and git no GitHub token', () => {
    publish(options({ env: { GH_TOKEN: 'env-token' } }));
    const [resolve] = named('uv', 'pip');
    expect(resolve?.env).toEqual({});
    expect(JSON.stringify(resolve)).not.toContain('env-token');
  });

  it('packs with --pack-only and publishes nothing, so the publish job can take the files', () => {
    publish(options({ gate: false, packOnly: true }));
    expect(calls.some((c) => c.args.some((a) => a.endsWith('tools/release/pack.mjs')))).toBe(true);
    const notes = calls.find((c) => c.args.some((a) => a.endsWith('tools/release/notes.mts')));
    expect(notes?.args.at(-1)).toBe(join(root, 'dist/release/release-notes.md'));
    expect(named('npm', 'whoami')).toEqual([]);
    expect(named('npm', 'publish')).toEqual([]);
    expect(named('gh', 'release')).toEqual([]);
    expect(named('gh', 'auth')).toEqual([]);
    expect(lines.at(-1)).toBe(`packed ${TAG} in dist/release`);
  });

  it('refuses a tarball whose version is not the version of the tag', () => {
    answers[`tar -xzOf ${join(root, 'dist/release/tarballs/a.tgz')}`] = { status: 0, stdout: JSON.stringify({ name: '@launchwrighthq/a', version: '1.2.2' }) };
    expect(() => publish(options())).toThrow(`a.tgz holds @launchwrighthq/a@1.2.2, not version 1.2.3 of tag ${TAG}`);
    expect(named('npm', 'publish')).toEqual([]);
  });

  it('stops at the first step that fails', () => {
    answers['sh -c'] = { status: 1, stdout: '' };
    expect(() => publish(options())).toThrow('gate failed');
    expect(named('npm', 'publish')).toEqual([]);
  });
});

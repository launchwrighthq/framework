import { execFileSync, spawnSync } from 'node:child_process';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type ReleaseOptions, runRelease } from '../../../src/index.mts';
import { shellRunnerWithin } from '../../../src/services/release.mts';
import { bareOrigin, type Repo, repo, repoAt, sink } from '../../support/repo.mts';

const now = new Date('2026-11-20T10:31:07Z');

const workspace = {
  'package.json': '{\n  "name": "demo",\n  "version": "1.4.0",\n  "workspaces": ["apps/*"]\n}\n',
  'apps/api/package.json': '{ "name": "@demo/api", "version": "1.4.0" }\n',
  'pyproject.toml': '[project]\nname = "demo"\nversion = "1.4.0"\n',
  'CHANGELOG.md': '# Changelog\n\n## 1.4.0 (2026-11-01)\n\n- first\n',
};

/** A project at 1.4.0, tagged v1.4.0, with a feat and a fix after the tag. */
async function released(): Promise<Repo> {
  const r = await repo('1.4.0', workspace);
  r.git('tag', '-a', 'v1.4.0', '-m', 'v1.4.0');
  r.commit('feat(telegram): add the /version command', { 'apps/api/a.txt': 'a\n' });
  r.commit('fix(client): keep the locale after a reload', { 'apps/api/b.txt': 'b\n' });
  r.commit('docs: explain the stamp', { 'docs.md': 'x\n' });
  return r;
}

function options(r: Repo, extra: Partial<ReleaseOptions> = {}): ReleaseOptions & { lines: string[]; commands: string[] } {
  const out = sink();
  const commands: string[] = [];
  return {
    root: r.root,
    base: 'main',
    verify: 'lw verify',
    now,
    out: out.write,
    run: (command) => {
      commands.push(command);
      return 0;
    },
    lines: out.lines,
    commands,
    ...extra,
  };
}

const sha7 = (r: Repo, ref: string): string => r.git('rev-parse', '--short=7', ref);

describe('runRelease', () => {
  it('writes VERSION, the copies and the changelog section, then makes one commit and one annotated tag', async () => {
    const r = await released();
    const before = r.git('rev-parse', 'HEAD');
    const opts = options(r);
    const result = runRelease(opts);
    expect(result.state).toBe('tagged');
    expect(r.read('VERSION')).toBe('1.5.0\n');
    expect(r.read('package.json')).toBe(workspace['package.json'].replace('1.4.0', '1.5.0'));
    expect(r.read('apps/api/package.json')).toBe(workspace['apps/api/package.json'].replace('1.4.0', '1.5.0'));
    expect(r.read('pyproject.toml')).toBe(workspace['pyproject.toml'].replace('1.4.0', '1.5.0'));
    expect(r.read('CHANGELOG.md')).toBe(
      `# Changelog\n\n## 1.5.0 (2026-11-20)\n\n### Features\n- telegram: add the /version command (${sha7(r, 'HEAD~3')})\n\n### Fixes\n- client: keep the locale after a reload (${sha7(r, 'HEAD~2')})\n\n## 1.4.0 (2026-11-01)\n\n- first\n`,
    );
    expect(r.git('rev-parse', 'HEAD~1')).toBe(before);
    expect(r.git('log', '-1', '--format=%s')).toBe('chore(release): v1.5.0');
    expect(r.git('cat-file', '-t', 'v1.5.0')).toBe('tag');
    expect(r.git('rev-parse', 'v1.5.0^{commit}')).toBe(r.git('rev-parse', 'HEAD'));
    expect(r.git('status', '--porcelain')).toBe('');
    expect(opts.commands).toEqual(['uv lock', 'lw verify']);
    expect(opts.lines[0]).toBe('release 1.4.0 -> 1.5.0 (minor: feat ' + sha7(r, 'HEAD~3') + ')');
    expect(opts.lines.at(-1)).toBe('push with: git push --atomic origin main refs/tags/v1.5.0');
  });

  it('restores every file and commits nothing when lw verify fails', async () => {
    const r = await released();
    const head = r.git('rev-parse', 'HEAD');
    // The failing verify also writes a file, and the restore takes that back too.
    const opts = options(r, { run: (command, cwd) => (command === 'lw verify' ? (spawnSync('bash', ['-c', 'echo broken > VERSION; exit 1'], { cwd }).status ?? 1) : 0) });
    expect(() => runRelease(opts)).toThrow(expect.objectContaining({ code: 'release.verify' }));
    expect(r.git('status', '--porcelain')).toBe('');
    expect(r.read('VERSION')).toBe('1.4.0\n');
    expect(r.git('rev-parse', 'HEAD')).toBe(head);
    expect(r.git('tag', '--list', 'v1.5.0')).toBe('');
  });

  it('keeps the release commit and names the tag command when git tag fails', async () => {
    const r = await released();
    // A signed tag with a gpg program that always fails makes git tag -a fail after the commit.
    r.git('config', 'tag.gpgSign', 'true');
    r.git('config', 'gpg.program', 'false');
    const opts = options(r);
    expect(() => runRelease(opts)).toThrow(
      expect.objectContaining({
        code: 'release.tag',
        message: 'git tag -a v1.5.0 -m v1.5.0 failed after the commit chore(release): v1.5.0; fix the cause, then run git tag -a v1.5.0 -m v1.5.0',
      }),
    );
    expect(r.git('log', '-1', '--format=%s')).toBe('chore(release): v1.5.0');
    expect(r.git('tag', '--list', 'v1.5.0')).toBe('');
    expect(r.git('status', '--porcelain')).toBe('');
  });

  it('prints the plan and changes nothing on a dry run', async () => {
    const r = await released();
    const opts = options(r, { dryRun: true, bump: 'major' });
    expect(runRelease(opts).state).toBe('planned');
    expect(opts.lines.slice(0, 3)).toEqual(['release 1.4.0 -> 2.0.0 (major: named by the argument)', '3 commits since v1.4.0', '']);
    expect(opts.lines).toContain('## 2.0.0 (2026-11-20)');
    expect(r.git('status', '--porcelain')).toBe('');
    expect(opts.commands).toEqual([]);
  });

  it('names each file that it writes and each lockfile command in the plan of a dry run', async () => {
    const r = await released();
    const opts = options(r, { dryRun: true });
    runRelease(opts);
    expect(opts.lines.filter((l) => /^(writes|runs) /.test(l))).toEqual([
      'writes VERSION',
      'writes package.json',
      'writes pyproject.toml',
      'writes apps/api/package.json',
      'writes CHANGELOG.md',
      'runs uv lock',
    ]);
  });

  it('writes only the version fields that isCopy keeps, and commits only the files that changed', async () => {
    const r = await released();
    runRelease(options(r, { isCopy: (c) => c.file !== 'apps/api/package.json' }));
    expect(r.read('apps/api/package.json')).toBe(workspace['apps/api/package.json']);
    expect(r.read('package.json')).toBe(workspace['package.json'].replace('1.4.0', '1.5.0'));
    expect(r.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['CHANGELOG.md', 'VERSION', 'package.json', 'pyproject.toml']);
  });

  it('refuses a dirty tree, another branch, no new commit and an existing tag', async () => {
    const dirty = await released();
    dirty.write('notes.txt', 'x\n');
    expect(() => runRelease(options(dirty))).toThrow(expect.objectContaining({ code: 'release.dirty' }));

    const branch = await released();
    branch.git('checkout', '-q', '-b', 'feature');
    expect(() => runRelease(options(branch))).toThrow(expect.objectContaining({ code: 'release.branch' }));

    const none = await repo('1.4.0', workspace);
    none.git('tag', '-a', 'v1.4.0', '-m', 'v1.4.0');
    expect(() => runRelease(options(none))).toThrow(expect.objectContaining({ code: 'release.commits.none' }));

    const tagged = await released();
    tagged.git('tag', 'v1.5.0', 'HEAD~1');
    expect(() => runRelease(options(tagged, { bump: 'minor' }))).toThrow(expect.objectContaining({ code: 'release.tag.exists' }));
  });

  it('refuses a tag that exists on origin only', async () => {
    const r = await released();
    const bare = await bareOrigin(r);
    execFileSync('git', ['tag', 'v1.5.0', 'main'], { cwd: bare });
    expect(() => runRelease(options(r))).toThrow(expect.objectContaining({ code: 'release.tag.exists', message: 'tag v1.5.0 exists on origin already' }));
  });

  it('refreshes the pnpm lockfile when the project has one', async () => {
    const r = await released();
    r.commit('chore: add a lockfile', { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" });
    const opts = options(r);
    runRelease(opts);
    expect(opts.commands).toEqual(['pnpm install --lockfile-only', 'uv lock', 'lw verify']);
  });

  it('runs no uv lock when it writes no pyproject copy', async () => {
    const r = await released();
    const opts = options(r, { isCopy: (c) => c.kind !== 'pyproject.toml' });
    runRelease(opts);
    expect(opts.commands).toEqual(['lw verify']);
    expect(r.read('pyproject.toml')).toBe(workspace['pyproject.toml']);
  });

  it('writes and commits a source copy, and runs no lockfile command for it', async () => {
    const r = await released();
    r.commit('chore: add the version module', { 'apps/api/version.py': 'VERSION = "1.4.0"\n' });
    const opts = options(r, { sources: ['apps/api/version.py'], isCopy: (c) => c.kind === 'source' });
    runRelease(opts);
    expect(r.read('apps/api/version.py')).toBe('VERSION = "1.5.0"\n');
    expect(r.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['CHANGELOG.md', 'VERSION', 'apps/api/version.py']);
    expect(opts.commands).toEqual(['lw verify']);
  });

  it('runs no pnpm lockfile command when it writes no package.json copy', async () => {
    const r = await released();
    r.commit('chore: add a lockfile', { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" });
    const opts = options(r, { isCopy: (c) => c.kind !== 'package.json' });
    runRelease(opts);
    expect(opts.commands).toEqual(['uv lock', 'lw verify']);
  });
});

describe('runRelease --push', () => {
  it('pushes the branch and the tag to a bare origin together', async () => {
    const r = await released();
    const bare = await bareOrigin(r);
    const result = runRelease(options(r, { push: true }));
    expect(result.state).toBe('pushed');
    const remote = (ref: string): string => execFileSync('git', ['rev-parse', '-q', '--verify', ref], { cwd: bare, encoding: 'utf8' }).trim();
    expect(remote('refs/heads/main')).toBe(r.git('rev-parse', 'HEAD'));
    expect(remote('refs/tags/v1.5.0^{commit}')).toBe(r.git('rev-parse', 'HEAD'));
  });

  it('leaves neither the branch nor the tag on origin when the push is refused', async () => {
    const r = await released();
    const bare = await bareOrigin(r);
    // Another clone moves origin/main, so the push of main is not a fast forward.
    const other = await tmpDir();
    execFileSync('git', ['clone', '-q', bare, other]);
    const peer = repoAt(other);
    peer.git('config', 'user.name', 'peer');
    peer.git('config', 'user.email', 'peer@example.com');
    peer.git('config', 'commit.gpgsign', 'false');
    peer.commit('fix: a peer change', { 'peer.txt': 'p\n' });
    peer.git('push', '-q', 'origin', 'main');
    const peerHead = peer.git('rev-parse', 'HEAD');

    expect(() => runRelease(options(r, { push: true }))).toThrow(expect.objectContaining({ code: 'release.push' }));
    expect(execFileSync('git', ['rev-parse', 'refs/heads/main'], { cwd: bare, encoding: 'utf8' }).trim()).toBe(peerHead);
    expect(execFileSync('git', ['tag', '--list', 'v1.5.0'], { cwd: bare, encoding: 'utf8' }).trim()).toBe('');
    expect(r.git('tag', '--list', 'v1.5.0')).toBe('v1.5.0');
  });
});

describe('runRelease upgrade note', () => {
  /** A framework at 0.4.1, tagged v0.4.1, with one breaking commit after the tag. */
  async function breaking(): Promise<Repo> {
    const r = await repo('0.4.1');
    r.git('tag', '-a', 'v0.4.1', '-m', 'v0.4.1');
    r.commit('feat(config)!: read the default of an invalid row', { 'modules/config/a.txt': 'a\n' });
    return r;
  }

  it('refuses a framework release with a breaking change and no upgrade note', async () => {
    const r = await breaking();
    const head = r.git('rev-parse', 'HEAD');
    const opts = options(r, { layout: 'framework' });
    expect(() => runRelease(opts)).toThrow(
      expect.objectContaining({
        code: 'release.upgrade.missing',
        message: `0.5.0 has a breaking change (${sha7(r, 'HEAD')} read the default of an invalid row), so it needs the upgrade note docs/upgrading/0.5.0.md; write and commit the note, then run the release again`,
        context: { version: '0.5.0', file: 'docs/upgrading/0.5.0.md', breaking: [sha7(r, 'HEAD')] },
      }),
    );
    expect([r.read('VERSION'), r.git('rev-parse', 'HEAD'), r.git('tag', '--list', 'v0.5.0'), opts.commands]).toEqual(['0.4.1\n', head, '', []]);
  });

  it('refuses a framework release with a BREAKING CHANGE footer and no ! in the subject', async () => {
    const r = await repo('0.4.1');
    r.git('tag', '-a', 'v0.4.1', '-m', 'v0.4.1');
    r.commit('docs: add the 0.5.0 upgrade note', { 'docs/upgrading/0.5.0.md': '# Upgrade to 0.5.0\n' });
    r.commit('feat(http): refuse a repeated key\n\nBREAKING CHANGE: a repeated key answers 400', { 'modules/http/a.txt': 'a\n' });
    const head = r.git('rev-parse', 'HEAD');
    const opts = options(r, { layout: 'framework' });
    expect(() => runRelease(opts)).toThrow(
      expect.objectContaining({
        code: 'release.breaking.unmarked',
        message: `1 commits hold a BREAKING CHANGE footer and no ! in the subject (${sha7(r, 'HEAD')} refuse a repeated key); reword each subject to type(scope)!: and run the release again`,
        context: { unmarked: [sha7(r, 'HEAD')] },
      }),
    );
    expect([r.read('VERSION'), r.git('rev-parse', 'HEAD')]).toEqual(['0.4.1\n', head]);
  });

  it('releases a breaking change once its upgrade note is committed', async () => {
    const r = await breaking();
    r.commit('docs: add the 0.5.0 upgrade note', { 'docs/upgrading/0.5.0.md': '# Upgrade to 0.5.0\n' });
    expect(runRelease(options(r, { layout: 'framework' })).state).toBe('tagged');
    expect(r.read('VERSION')).toBe('0.5.0\n');
  });

  it('writes the release date on the Date line of the upgrade note in the release commit', async () => {
    const r = await breaking();
    r.commit('docs: add the 0.5.0 upgrade note', { 'docs/upgrading/0.5.0.md': '# Upgrade to 0.5.0\n\nDate: not released yet.\n\nRun lw add stats.\n' });
    const opts = options(r, { layout: 'framework' });
    runRelease(opts);
    expect(r.read('docs/upgrading/0.5.0.md')).toBe('# Upgrade to 0.5.0\n\nDate: 2026-11-20.\n\nRun lw add stats.\n');
    expect(r.git('show', '--name-only', '--format=', 'HEAD').split('\n')).toContain('docs/upgrading/0.5.0.md');
    expect(opts.lines).toContain('writes docs/upgrading/0.5.0.md');
  });

  it('refuses a framework patch while an upgrade note of a later version is committed', async () => {
    const r = await repo('0.4.1');
    r.git('tag', '-a', 'v0.4.1', '-m', 'v0.4.1');
    r.commit('refactor(testing): move the helpers into services', { 'modules/testing/a.txt': 'a\n' });
    r.commit('docs: add the 0.5.0 upgrade note', { 'docs/upgrading/0.5.0.md': '# Upgrade to 0.5.0\n' });
    const head = r.git('rev-parse', 'HEAD');
    const opts = options(r, { layout: 'framework', bump: 'patch' });
    expect(() => runRelease(opts)).toThrow(
      expect.objectContaining({
        code: 'release.upgrade.ahead',
        message: '0.4.2 is older than the upgrade note docs/upgrading/0.5.0.md, so the base branch holds work for 0.5.0; release 0.5.0, or move the note out first',
        context: { version: '0.4.2', notes: ['docs/upgrading/0.5.0.md'] },
      }),
    );
    expect([r.read('VERSION'), r.git('rev-parse', 'HEAD'), r.git('tag', '--list', 'v0.4.2'), opts.commands]).toEqual(['0.4.1\n', head, '', []]);
    expect(runRelease(options(r, { layout: 'framework', bump: 'minor' })).state).toBe('tagged');
  });

  it('needs no upgrade note for a project release with a breaking change', async () => {
    const r = await breaking();
    expect(runRelease(options(r)).state).toBe('tagged');
  });
});

describe('shellRunnerWithin', () => {
  it('stops a stuck command with release.run.timeout when its budget runs out', async () => {
    const cwd = await tmpDir();
    const started = performance.now();
    expect(() => shellRunnerWithin(200)('sleep 60', cwd)).toThrow(expect.objectContaining({ code: 'release.run.timeout' }));
    // The stub sleeps 60 s: an end well before that proves the budget stopped it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

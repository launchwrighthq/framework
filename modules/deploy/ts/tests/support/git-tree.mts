import { createHash } from 'node:crypto';
import type { GitResult, GitRunner } from '../../src/index.mts';

/** The object id that git gives a blob of `text`. */
export function blobId(text: string): string {
  return createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
}

/**
 * A git over commits in memory. It answers `ls-tree -r -z --full-tree`, `show <sha>:<path>`,
 * `rev-list --count` and `archive` (which writes nothing). `calls` holds each command line.
 */
export class FakeGitTree implements GitRunner {
  readonly commits = new Map<string, Record<string, string>>();
  readonly calls: string[] = [];
  /** The paths that are symbolic links in every commit. The text of such a file is its target. */
  readonly links = new Set<string>();

  /** Adds a commit with the files of `base` and `changes`, and returns its sha. */
  commit(changes: Record<string, string>, base?: string): string {
    const files = { ...(base === undefined ? {} : this.commits.get(base)), ...changes };
    const sha = createHash('sha1').update(`${this.commits.size} ${JSON.stringify(files)}`).digest('hex');
    this.commits.set(sha, files);
    return sha;
  }

  async git(args: string[]): Promise<GitResult> {
    this.calls.push(args.join(' '));
    const ok = (stdout = ''): GitResult => ({ code: 0, stdout, stderr: '' });
    const missing = (what: string): GitResult => ({ code: 128, stdout: '', stderr: `fatal: ${what}\n` });
    const [verb] = args;
    if (verb === 'ls-tree') {
      const files = this.commits.get(args[args.length - 1] as string);
      if (files === undefined) return missing('not a tree object');
      return ok(Object.entries(files).map(([path, text]) => `${this.links.has(path) ? '120000' : '100644'} blob ${blobId(text)}\t${path}\0`).join(''));
    }
    if (verb === 'show') {
      const [sha, path] = (args[1] as string).split(/:(.*)/s);
      const text = this.commits.get(sha as string)?.[path as string];
      return text === undefined ? missing(`path '${path}' does not exist`) : ok(text);
    }
    if (verb === 'rev-list') {
      const index = [...this.commits.keys()].indexOf(args[args.length - 1] as string);
      return index < 0 ? missing('bad revision') : ok(`${index + 1}\n`);
    }
    if (verb === 'archive') return this.commits.has(args[args.length - 1] as string) ? ok() : missing('not a valid object name');
    return { code: 2, stdout: '', stderr: `fake git: no answer for ${args.join(' ')}` };
  }
}

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

/**
 * The files of a pnpm project with two app images: `api` depends on `packages/core`, which
 * depends on `packages/util`; `web` depends on `packages/ui`.
 */
export function projectFiles(): Record<string, string> {
  return {
    VERSION: '1.4.0\n',
    'package.json': json({ name: 'acme', private: true }),
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'contracts/apps.json': json({
      apps: {
        api: { runtime: 'node', path: 'apps/api', processes: {} },
        web: { runtime: 'node', path: 'apps/web', processes: {} },
        console: { runtime: 'web', path: 'apps/console', processes: {} },
      },
    }),
    'apps/api/package.json': json({ name: '@acme/api', dependencies: { '@acme/core': 'workspace:*' } }),
    'apps/api/Dockerfile': 'FROM node:22\n',
    'apps/api/src/main.mts': 'export {};\n',
    'apps/web/package.json': json({ name: '@acme/web', dependencies: { '@acme/ui': 'workspace:*' } }),
    'apps/web/Dockerfile': 'FROM node:22\n',
    'apps/web/src/main.mts': 'export {};\n',
    'apps/console/package.json': json({ name: '@acme/console' }),
    'apps/console/index.html': '<!doctype html>\n',
    'packages/core/package.json': json({ name: '@acme/core', dependencies: { '@acme/util': 'workspace:*' } }),
    'packages/core/index.mts': 'export const core = 1;\n',
    'packages/util/package.json': json({ name: '@acme/util' }),
    'packages/util/index.mts': 'export const util = 1;\n',
    'packages/ui/package.json': json({ name: '@acme/ui' }),
    'packages/ui/index.mts': 'export const ui = 1;\n',
  };
}

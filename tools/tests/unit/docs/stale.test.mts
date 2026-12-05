import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { findCopies, writeCopies } from '../../../../modules/release/ts/src/index.mts';
import { guideLink, readGuidePages } from '../../../docs/frontmatter.mts';
import { formatStale, markPage, sourceHash, staleReport } from '../../../docs/stale.mts';

const MINI = resolve(import.meta.dirname, '../../../fixtures/docs/mini-repo');
const ALPHA = 'docs/site/digging-deeper/alpha.md';
const NOTES = 'docs/site/prologue/release-notes.md';
const README = 'modules/alpha/README.md';
const MODULES = ['alpha', 'beta'];

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  );
}

async function repo(): Promise<{ root: string; files: string[] }> {
  const root = await tmpDir();
  cpSync(MINI, root, { recursive: true });
  return { root, files: listFiles(root) };
}

describe('staleReport', () => {
  it('lists a page whose source changed', async () => {
    const { root, files } = await repo();
    markPage(root, files, ALPHA, 'abc1234');
    writeFileSync(join(root, README), `${readFileSync(join(root, README), 'utf8')}\nMore.\n`);
    const report = staleReport(root, files, MODULES);
    expect(report.stale.map((s) => s.page)).toEqual([ALPHA]);
    expect(report.stale[0]).toMatchObject({ commit: 'abc1234', changed: [README], emptyGlobs: [] });
  });
  it('drops a page after mark', async () => {
    const { root, files } = await repo();
    markPage(root, files, ALPHA, 'abc1234');
    writeFileSync(join(root, README), 'changed\n');
    markPage(root, files, ALPHA, 'def5678');
    expect(staleReport(root, files, MODULES).stale).toEqual([]);
  });
  it('lists a module that no page covers', async () => {
    const { root, files } = await repo();
    expect(staleReport(root, files, MODULES).uncovered).toEqual(['beta']);
  });
  it('lists a page with sources and no synced block', async () => {
    const { root, files } = await repo();
    expect(staleReport(root, files, MODULES).unmarked).toEqual([ALPHA]);
  });
  it('marks a page stale when a glob matches no file', async () => {
    const { root, files } = await repo();
    markPage(root, files, ALPHA, 'abc1234');
    renameSync(join(root, README), join(root, 'modules/alpha/README.old'));
    const report = staleReport(root, files.filter((f) => f !== README), MODULES);
    expect(report.stale[0]?.emptyGlobs).toEqual([README]);
  });
  it('never lists a page with empty sources', async () => {
    const { root, files } = await repo();
    const report = staleReport(root, files, MODULES);
    expect([...report.stale.map((s) => s.page), ...report.unmarked]).not.toContain(NOTES);
  });
  it('narrows changed paths with the git callback', async () => {
    const { root, files } = await repo();
    markPage(root, files, ALPHA, 'abc1234');
    writeFileSync(join(root, README), 'changed\n');
    const seen: string[] = [];
    const report = staleReport(root, files, MODULES, (commit, paths) => {
      seen.push(commit);
      return paths.filter((p) => p === README);
    });
    expect(seen).toEqual(['abc1234']);
    expect(report.stale[0]?.changed).toEqual([README]);
  });
});

describe('markPage', () => {
  it('keeps the body bytes unchanged', async () => {
    const { root, files } = await repo();
    const body = (): string => readFileSync(join(root, ALPHA), 'utf8').split('\n---\n').slice(1).join('\n---\n');
    const before = body();
    markPage(root, files, ALPHA, 'abc1234');
    expect(body()).toBe(before);
    expect(readGuidePages(root, files).find((p) => p.path === ALPHA)?.synced?.commit).toBe('abc1234');
  });
  it('writes the hash of the sources', async () => {
    const { root, files } = await repo();
    markPage(root, files, ALPHA, 'abc1234');
    const page = readGuidePages(root, files).find((p) => p.path === ALPHA);
    expect(page?.synced?.hash).toBe(sourceHash(root, files, [README]).hash);
  });
});

describe('sourceHash', () => {
  it('ignores the order of the globs', async () => {
    const { root, files } = await repo();
    const a = sourceHash(root, files, [README, 'modules/beta/**']);
    const b = sourceHash(root, files, ['modules/beta/**', README]);
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it('matches a glob with a wildcard or a brace in its first folders', async () => {
    const { root, files } = await repo();
    const both = ['modules/alpha/README.md', 'modules/beta/README.md'];
    expect(sourceHash(root, files, ['**/README.md']).matched).toEqual(both);
    expect(sourceHash(root, files, ['modules/{alpha,beta}/README.md']).matched).toEqual(both);
    expect(sourceHash(root, files, ['modules/*/README.md', 'modules/alpha/README.md']).matched).toEqual(both);
  });
  it('reports a glob that matches no file', async () => {
    const { root, files } = await repo();
    expect(sourceHash(root, files, ['modules/gamma/**']).empty).toEqual(['modules/gamma/**']);
  });
});

const THEME = 'themes/one/package.json';
const PYPROJECT = 'modules/alpha/py/pyproject.toml';
const SKELETON = 'skeleton/package.json';
const MANIFESTS = [THEME, PYPROJECT, SKELETON];

/** The mini repo with a pnpm and a uv workspace, two version copies and one manifest outside the workspace. */
async function releaseRepo(): Promise<{ root: string; files: string[] }> {
  const { root, files } = await repo();
  const pkg = (name: string): string =>
    `${JSON.stringify({ name, version: '0.5.2', scripts: { build: 'tsc' }, dependencies: { '@launchwrighthq/ui': 'workspace:*', zod: '^4.1.0' } }, null, 2)}\n`;
  mkdirSync(join(root, 'themes/one'), { recursive: true });
  mkdirSync(join(root, 'skeleton'), { recursive: true });
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - themes/*\n');
  writeFileSync(join(root, 'pyproject.toml'), '[tool.uv.workspace]\nmembers = ["modules/*/py"]\n');
  writeFileSync(join(root, THEME), pkg('@launchwrighthq/theme-one'));
  writeFileSync(join(root, SKELETON), pkg('__NAME__'));
  writeFileSync(join(root, PYPROJECT), '[project]\nname = "launchwright-alpha"\nversion = "0.5.2"\ndependencies = ["httpx>=0.28"]\n');
  return { root, files: [...files, 'pnpm-workspace.yaml', 'pyproject.toml', THEME, SKELETON] };
}

function edit(root: string, file: string, from: string, to: string): void {
  const text = readFileSync(join(root, file), 'utf8');
  if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(join(root, file), text.replace(from, to));
}

describe('sourceHash and a release', () => {
  it('ignores the version that a release writes into each copy', async () => {
    const { root, files } = await releaseRepo();
    const before = sourceHash(root, files, [THEME, PYPROJECT]).hash;
    expect(writeCopies(root, findCopies(root), '0.6.0').sort()).toEqual([PYPROJECT, THEME]);
    expect(sourceHash(root, files, [THEME, PYPROJECT]).hash).toBe(before);
  });
  it('keeps a page synced after a release', async () => {
    const { root, files } = await releaseRepo();
    writeFileSync(join(root, ALPHA), readFileSync(join(root, ALPHA), 'utf8').replace(`  - ${README}\n`, `  - ${README}\n  - ${THEME}\n  - ${PYPROJECT}\n`));
    markPage(root, files, ALPHA, 'abc1234');
    writeCopies(root, findCopies(root), '0.6.0');
    expect(staleReport(root, files, MODULES).stale).toEqual([]);
  });
  it.each([
    [THEME, '"zod": "^4.1.0"', '"zod": "^4.2.0"'],
    [THEME, '"build": "tsc"', '"build": "tsc -b"'],
    [THEME, '"@launchwrighthq/ui": "workspace:*"', '"@launchwrighthq/ui": "workspace:^"'],
    [PYPROJECT, '"httpx>=0.28"', '"httpx>=0.29"'],
    [SKELETON, '"version": "0.5.2"', '"version": "0.6.0"'],
  ])('changes with an edit of %s from %s to %s', async (file, from, to) => {
    const { root, files } = await releaseRepo();
    const before = sourceHash(root, files, MANIFESTS).hash;
    edit(root, file, from, to);
    expect(sourceHash(root, files, MANIFESTS).hash).not.toBe(before);
  });
});

describe('readGuidePages', () => {
  it('skips index and reference pages', async () => {
    const { root, files } = await repo();
    const extra = ['docs/site/index.md', 'docs/site/reference/cli.md'];
    expect(readGuidePages(root, [...files, ...extra]).map((p) => p.path)).toEqual([ALPHA, NOTES]);
  });
  it('derives the link from the path', () => {
    expect(guideLink('docs/site/digging-deeper/queues.md')).toBe('/digging-deeper/queues');
  });
});

describe('formatStale', () => {
  it('prints the lines of the spec', () => {
    const lines = formatStale({
      stale: [{ page: 'p.md', commit: 'abc', changed: ['a', 'b'], emptyGlobs: ['x/*'] }],
      uncovered: ['beta'],
      unmarked: ['q.md'],
    });
    expect(lines).toEqual(['stale p.md (2 files changed since abc) glob x/* matches no file', '  a', '  b', 'uncovered beta', 'unmarked q.md']);
  });
});

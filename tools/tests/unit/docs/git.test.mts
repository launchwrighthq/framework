import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { readGuidePages } from '../../../docs/frontmatter.mts';
import { LS_FILES_ARGS, presentFiles } from '../../../docs/git.mts';
import { markPage, staleReport } from '../../../docs/stale.mts';

const MINI = resolve(import.meta.dirname, '../../../fixtures/docs/mini-repo');
const ALPHA = 'docs/site/digging-deeper/alpha.md';
const README = 'modules/alpha/README.md';
const FILES = [ALPHA, 'docs/site/prologue/release-notes.md', README, 'modules/alpha/module.toml'];

async function repo(): Promise<string> {
  const root = await tmpDir();
  cpSync(MINI, root, { recursive: true });
  return root;
}

describe('LS_FILES_ARGS', () => {
  it('lists new files that git does not track yet', () => {
    expect(LS_FILES_ARGS).toEqual(['ls-files', '--cached', '--others', '--exclude-standard']);
  });
});

describe('presentFiles', () => {
  it('keeps a new guide page that is on disk', async () => {
    const root = await repo();
    const page = 'docs/site/digging-deeper/beta.md';
    mkdirSync(join(root, 'docs/site/digging-deeper'), { recursive: true });
    writeFileSync(join(root, page), '---\ntitle: Beta\nsources: []\n---\n\n# Beta\n');
    expect(readGuidePages(root, presentFiles(root, [...FILES, page])).map((p) => p.path)).toContain(page);
  });
  it('turns a deleted source into an empty glob', async () => {
    const root = await repo();
    markPage(root, FILES, ALPHA, 'abc1234');
    rmSync(join(root, README));
    const report = staleReport(root, presentFiles(root, FILES), ['alpha']);
    expect(report.stale[0]?.emptyGlobs).toEqual([README]);
  });
});

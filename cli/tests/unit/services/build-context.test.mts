import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contextMatches } from '../../../src/services/build-context.mts';
import { writeTree } from '../../support/file-tree.mts';

const FILES = {
  'package.json': '{}',
  '.npmrc': '',
  'src/index.ts': '',
  'src/ui/button.ts': '',
  'packages/db/package.json': '{}',
  'my dir/a.ts': '',
  'app/[id]/page.ts': '',
  'node_modules/kit/index.ts': '',
  'packages/db/node_modules/kit/index.ts': '',
  '.git/hooks/pre-commit.ts': '',
  '.venv/lib/site.ts': '',
};

/** What each source matches in a context with `files`. A folder has a `/` at the end. */
async function matches(files: Record<string, string>, ...sources: string[]): Promise<string[][]> {
  const root = await writeTree(files);
  const found = await contextMatches(root, join(root, 'Dockerfile'));
  return sources.map((source) => found(source).map((m) => (m.folder ? `${m.path}/` : m.path)).sort());
}

describe('contextMatches', () => {
  it('gives the file or the folder of a plain path, and nothing for a missing one', async () => {
    expect(await matches(FILES, 'src', 'src/index.ts', 'missing', 'src/index.ts/x')).toEqual([['src/'], ['src/index.ts'], [], []]);
  });

  it('gives the files and the folders of a glob', async () => {
    expect(await matches(FILES, 'pack*', 'src/*.ts', 'src/*', '*/db', 'my\\ dir', '.npmr[c]', 'missing/*')).toEqual([
      ['package.json', 'packages/'],
      ['src/index.ts'],
      ['src/index.ts', 'src/ui/'],
      ['packages/db/'],
      ['my dir/'],
      ['.npmrc'],
      [],
    ]);
  });

  it('reads each folder depth of a double star, and no dependency or git folder', async () => {
    expect(await matches(FILES, '**/*.ts', '**/package.json')).toEqual([
      ['app/[id]/page.ts', 'my dir/a.ts', 'src/index.ts', 'src/ui/button.ts'],
      ['package.json', 'packages/db/package.json'],
    ]);
  });

  it('gives a path with brackets in its name as it stands', async () => {
    expect(await matches(FILES, 'app/[id]/page.ts')).toEqual([['app/[id]/page.ts']]);
  });

  it('gives nothing for a glob that Docker refuses', async () => {
    expect(await matches(FILES, '[z-a]')).toEqual([[]]);
  });

  it('leaves out what .dockerignore names, and keeps what a later line adds again', async () => {
    const ignore = '# local data\n/data/\n**/*.gen.ts\nweb\n!web/keep.ts\n';
    const files = { 'data/a.ts': '', 'src/a.gen.ts': '', 'src/a.ts': '', 'web/keep.ts': '', 'web/drop.ts': '', '.dockerignore': ignore };
    expect(await matches(files, '**/*.ts', 'da*', 'data')).toEqual([['src/a.ts', 'web/keep.ts'], [], []]);
  });

  it('takes an ignored folder when a later line adds a path below it again', async () => {
    const files = { 'package.json': '{}', 'apps/api/src/m.ts': '', 'apps/api/notes.md': '', 'docs/a.md': '' };
    const sources = ['apps', 'app*', 'apps/api', 'apps/*', 'apps/api/src', 'apps/api/notes.md', '**/*.ts', 'docs'];
    const found = [['apps/'], ['apps/'], ['apps/api/'], ['apps/api/'], ['apps/api/src/'], [], ['apps/api/src/m.ts'], []];
    for (const line of ['!apps/api/src', '!apps/*/src', '!ap*/api/src', '!apps/**/src']) {
      expect(await matches({ ...files, '.dockerignore': `*\n!package.json\n${line}\n` }, ...sources), line).toEqual(found);
    }
    expect(await matches({ ...files, 'web/src/a.ts': '', '.dockerignore': '*\n!*/src\n' }, 'web', 'we*')).toEqual([['web/'], ['web/']]);
  });

  it('leaves an ignored folder out when no later line can add a path below it', async () => {
    const files = { 'apps/api/src/m.ts': '' };
    for (const ignore of ['*\n!package.json\n', '!apps/api/src\n*\n', '*\n!app\n!web/api\n']) {
      expect(await matches({ ...files, '.dockerignore': ignore }, 'apps', 'app*', '**/*.ts'), ignore).toEqual([[], [], []]);
    }
  });

  it('prefers the ignore file of the Dockerfile', async () => {
    const files = { 'data/a.ts': '', 'src/a.ts': '', '.dockerignore': 'data\n', 'Dockerfile.dockerignore': 'src\n' };
    expect(await matches(files, '**/*.ts')).toEqual([['data/a.ts']]);
  });

  it('leaves the paths of .gitignore out of a glob, at the root or at each depth', async () => {
    const files = { 'data/a.ts': '', 'src/data/b.ts': '', 'src/out/c.ts': '', 'lib/out/d.ts': '', '.gitignore': '# local\n/data/\nout\n' };
    expect(await matches(files, '**/*.ts', 'da*', 'data')).toEqual([['src/data/b.ts'], [], ['data/']]);
  });

  it('does not follow a linked folder', async () => {
    const root = await writeTree({ 'src/a.ts': '' });
    await symlink('..', join(root, 'src/up'));
    expect((await contextMatches(root, join(root, 'Dockerfile')))('**/*.ts')).toEqual([{ path: 'src/a.ts', folder: false }]);
  });
});

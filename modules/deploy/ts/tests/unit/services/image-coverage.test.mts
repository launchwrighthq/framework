import { describe, expect, it } from 'vitest';
import { checkImageCoverage } from '../../../src/services/image-coverage.mts';
import { FakeGitTree, projectFiles } from '../../support/git-tree.mts';

describe('checkImageCoverage', () => {
  it('finds a new package folder that no image takes and no ignore glob names', async () => {
    const git = new FakeGitTree();
    const commit = git.commit({ ...projectFiles(), 'packages/extra/package.json': '{"name":"@acme/extra"}\n', 'packages/extra/index.mts': 'export {};\n' });
    const findings = await checkImageCoverage({ git, commit, ignore: ['apps/console'] });
    expect(findings).toEqual([{ folder: 'packages/extra', message: 'packages/extra is an input of no app image. Add it to inputs of the images step, or to its ignore list.' }]);
  });

  it('passes when the folder is an input glob of an app', async () => {
    const git = new FakeGitTree();
    const commit = git.commit({ ...projectFiles(), 'packages/extra/index.mts': 'export {};\n' });
    expect(await checkImageCoverage({ git, commit, ignore: ['apps/console'], inputs: { api: ['packages/extra/**'] } })).toEqual([]);
  });

  it('passes when an ignore glob names the folder', async () => {
    const git = new FakeGitTree();
    const commit = git.commit({ ...projectFiles(), 'packages/docs-site/index.md': '# docs\n' });
    expect(await checkImageCoverage({ git, commit, ignore: ['apps/console', 'packages/docs-*'] })).toEqual([]);
  });

  it('counts a package that an app reaches only through another package', async () => {
    const git = new FakeGitTree();
    const commit = git.commit(projectFiles());
    expect((await checkImageCoverage({ git, commit })).map((f) => f.folder)).toEqual(['apps/console']);
  });
});

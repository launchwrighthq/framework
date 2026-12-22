import { describe, expect, it } from 'vitest';
import { checkImageCoverage, type CoverageInput } from '../../../src/services/image-coverage.mts';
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

  it('counts a folder that only a COPY line of an app Dockerfile names', async () => {
    const git = new FakeGitTree();
    const commit = git.commit({ ...projectFiles(), 'packages/extra/index.mts': 'export {};\n', 'apps/api/Dockerfile': 'FROM node:22\nCOPY packages/extra packages/extra\n' });
    expect(await checkImageCoverage({ git, commit, ignore: ['apps/console'] })).toEqual([]);
  });

  it('reads the Dockerfile of a build entry', async () => {
    const git = new FakeGitTree();
    const commit = git.commit({ ...projectFiles(), 'packages/extra/index.mts': 'export {};\n', 'Dockerfile.api': 'FROM node:22\nCOPY packages/extra extra\n' });
    const found = async (build: CoverageInput['build']) => (await checkImageCoverage({ git, commit, ignore: ['apps/console'], ...(build === undefined ? {} : { build }) })).map((f) => f.folder);
    expect([await found({ api: { dockerfile: 'Dockerfile.api' } }), await found(undefined)]).toEqual([[], ['packages/extra']]);
  });

  it('finds a package folder of which an image takes only the manifest', async () => {
    const found = async (...lines: string[]) => {
      const git = new FakeGitTree();
      const orphan = { 'packages/orphan/package.json': '{"name":"@acme/orphan"}\n', 'packages/orphan/setup.py': '', 'packages/orphan/tsconfig.json': '{}\n', 'packages/orphan/tsconfig.build.json': '{}\n', 'packages/orphan/index.mts': 'export {};\n' };
      const commit = git.commit({ ...projectFiles(), ...orphan, 'apps/api/Dockerfile': ['FROM node:22', ...lines, ''].join('\n') });
      return (await checkImageCoverage({ git, commit, ignore: ['apps/console'] })).map((f) => f.folder);
    };
    expect(await found('COPY --parents **/package.json ./')).toEqual(['packages/orphan']);
    expect(await found('COPY packages/orphan/package.json ./')).toEqual(['packages/orphan']);
    expect(await found('COPY --parents **/package.json **/tsconfig*.json ./')).toEqual(['packages/orphan']);
    expect(await found('COPY --parents **/setup.py ./')).toEqual(['packages/orphan']);
    expect(await found('COPY --parents **/package.json ./', 'COPY packages/orphan orphan')).toEqual([]);
  });

  it('counts the inputs, the contexts and the Dockerfile of an extra image', async () => {
    const git = new FakeGitTree();
    const packages = Object.fromEntries(['one', 'two', 'three'].map((name) => [`packages/${name}/index.mts`, 'export {};\n']));
    const commit = git.commit({ ...projectFiles(), ...packages, 'Dockerfile.admin': 'FROM nginx\nCOPY apps/console /srv\n' });
    const found = async (extra: CoverageInput['extra']) => (await checkImageCoverage({ git, commit, ...(extra === undefined ? {} : { extra }) })).map((f) => f.folder);
    const dockerfile = 'Dockerfile.admin';
    expect(await found(undefined)).toEqual(['apps/console', 'packages/one', 'packages/three', 'packages/two']);
    expect(await found({ admin: { dockerfile } })).toEqual(['packages/one', 'packages/three', 'packages/two']);
    expect(await found({ admin: { dockerfile, inputs: ['packages/two'], contexts: { three: 'packages/three' } } })).toEqual(['packages/one']);
    expect(await found({ admin: { dockerfile, context: 'packages/one' } })).toEqual(['apps/console', 'packages/three', 'packages/two']);
  });
});

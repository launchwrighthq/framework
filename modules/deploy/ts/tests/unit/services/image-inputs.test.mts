import { describe, expect, it } from 'vitest';
import { commitTree } from '../../../src/services/commit-tree.mts';
import { appInputs, inputHash } from '../../../src/services/image-inputs.mts';
import { workspacePackages } from '../../../src/services/workspace-graph.mts';
import { blobId, FakeGitTree, projectFiles } from '../../support/git-tree.mts';

async function inputsOf(files: Record<string, string>, app: string, path: string, extra: string[] = [], platforms = ['linux/amd64']) {
  const git = new FakeGitTree();
  const tree = await commitTree(git, git.commit(files));
  return appInputs(tree, await workspacePackages(tree), { app, path, platforms, extra });
}

describe('appInputs', () => {
  it('takes the app folder, the root manifests, the transitive packages and vendor', async () => {
    const files: Record<string, string> = { ...projectFiles(), 'vendor/lib/1.0.0/lib.tgz': 'tarball\n', 'README.md': '# acme\n' };
    const { files: inputs } = await inputsOf(files, 'api', 'apps/api');
    expect(inputs.map((f) => f.path)).toEqual([
      'apps/api/Dockerfile',
      'apps/api/package.json',
      'apps/api/src/main.mts',
      'package.json',
      'packages/core/index.mts',
      'packages/core/package.json',
      'packages/util/index.mts',
      'packages/util/package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'vendor/lib/1.0.0/lib.tgz',
    ]);
    expect(inputs[0]).toEqual({ path: 'apps/api/Dockerfile', oid: blobId(files['apps/api/Dockerfile'] as string) });
  });

  it.each([
    ['a list', ['./apps/*', 'packages/*/', '!packages/util']],
    ['an object with packages', { packages: ['apps/*', 'packages/core'] }],
  ])('follows the npm workspaces of the root package.json: %s', async (_form, workspaces) => {
    const files = projectFiles();
    delete files['pnpm-workspace.yaml'];
    delete files['pnpm-lock.yaml'];
    files['package.json'] = JSON.stringify({ name: 'acme', private: true, workspaces });
    files['package-lock.json'] = '{ "lockfileVersion": 3 }\n';
    files['apps/api/package.json'] = JSON.stringify({ name: '@acme/api', dependencies: { '@acme/core': '^1.0.0' } });
    files['packages/core/package.json'] = JSON.stringify({ name: '@acme/core', dependencies: { '@acme/util': '*' } });
    const found = await inputsOf(files, 'api', 'apps/api');
    expect(found.files.map((f) => f.path)).toEqual([
      'apps/api/Dockerfile',
      'apps/api/package.json',
      'apps/api/src/main.mts',
      'package-lock.json',
      'package.json',
      'packages/core/index.mts',
      'packages/core/package.json',
    ]);
    const bumped = await inputsOf({ ...files, 'package-lock.json': '{ "lockfileVersion": 3, "packages": {} }\n' }, 'api', 'apps/api');
    expect(bumped.tag).not.toBe(found.tag);
  });

  it('names the root package.json when it is no valid JSON', async () => {
    const files = projectFiles();
    delete files['pnpm-workspace.yaml'];
    files['package.json'] = '{ "workspaces": [';
    await expect(inputsOf(files, 'api', 'apps/api')).rejects.toMatchObject({ code: 'deploy.images.manifest', context: { file: 'package.json' } });
  });

  it('hashes the recipe version, the platforms and each path with its object id', async () => {
    const found = await inputsOf(projectFiles(), 'web', 'apps/web');
    expect(found.hash).toBe(inputHash(['linux/amd64'], found.files));
    expect(found.tag).toBe(`in-${found.hash.slice(0, 12)}`);
    expect((await inputsOf(projectFiles(), 'web', 'apps/web', [], ['linux/amd64', 'linux/arm64'])).tag).not.toBe(found.tag);
  });

  it('adds the files of the extra globs of the app', async () => {
    const files = { ...projectFiles(), 'infra/web.conf': 'listen 80;\n' };
    const { files: inputs } = await inputsOf(files, 'web', 'apps/web', ['infra/*.conf']);
    expect(inputs.map((f) => f.path)).toContain('infra/web.conf');
  });

  it('follows the uv workspace for a python app', async () => {
    const files = {
      'pyproject.toml': '[tool.uv.workspace]\nmembers = ["apps/*", "packages/*"]\n',
      'uv.lock': 'version = 1\n',
      'apps/worker/pyproject.toml': '[project]\nname = "acme-worker"\ndependencies = ["Acme_Core>=1.0"]\n',
      'apps/worker/Dockerfile': 'FROM python:3.12\n',
      'packages/core/pyproject.toml': '[project]\nname = "acme-core"\n',
      'packages/core/core.py': 'X = 1\n',
      'packages/other/pyproject.toml': '[project]\nname = "acme-other"\n',
    };
    const { files: inputs } = await inputsOf(files, 'worker', 'apps/worker');
    expect(inputs.map((f) => f.path)).toEqual(['apps/worker/Dockerfile', 'apps/worker/pyproject.toml', 'packages/core/core.py', 'packages/core/pyproject.toml', 'pyproject.toml', 'uv.lock']);
  });

  it('refuses an app folder without a Dockerfile', async () => {
    const files = projectFiles();
    delete files['apps/api/Dockerfile'];
    await expect(inputsOf(files, 'api', 'apps/api')).rejects.toMatchObject({ code: 'deploy.images.dockerfile', message: expect.stringContaining('apps/api/Dockerfile') });
  });
});

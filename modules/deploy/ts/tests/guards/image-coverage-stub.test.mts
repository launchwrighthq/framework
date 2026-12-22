import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkImageCoverage } from '../../src/services/image-coverage.mts';
import { FakeGitTree, projectFiles } from '../support/git-tree.mts';

/** The Dockerfile that `lw ci workflows` writes for a node app. */
const NODE_STUB = readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'ci', 'stubs', '@runtime', 'node', 'Dockerfile'), 'utf8');

describe('checkImageCoverage on the node image stub', () => {
  it('finds a package folder that no app declares, although the stub copies its manifest', async () => {
    const git = new FakeGitTree();
    const orphan = { 'packages/orphan/package.json': '{"name":"@acme/orphan"}\n', 'packages/orphan/index.mts': 'export {};\n' };
    const commit = git.commit({ ...projectFiles(), ...orphan, 'apps/api/Dockerfile': NODE_STUB, 'apps/web/Dockerfile': NODE_STUB });
    expect((await checkImageCoverage({ git, commit })).map((f) => f.folder)).toEqual(['apps/console', 'packages/orphan']);
  });
});

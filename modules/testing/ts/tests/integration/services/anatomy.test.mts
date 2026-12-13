import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { checkTestAnatomy } from '../../../src/services/anatomy.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { writeTree } from '../../support/tree.mts';

const run = promisify(execFile);

describe('checkTestAnatomy in a git checkout', () => {
  it('leaves out the files that .gitignore names', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      '.gitignore': 'venv/\nscratch/\n',
      'launchwright.config.ts': 'export default {};\n',
      'apps/api/src/routes.mts': '',
      'apps/api/tests/unit/routes.test.mts': '',
      'venv/lib/python3.12/site-packages/six/test_six.py': '',
      'apps/api/scratch/routes.test.mts': '',
      'apps/api/routes.test.mts': '',
    });
    await run('git', ['init', '-q'], { cwd: root });
    expect(checkTestAnatomy(root, 'project').map((f) => [f.file, f.message])).toEqual([
      ['apps/api/routes.test.mts', 'this test file is outside a tests/<tier>/ folder; move it to apps/api/tests/unit/routes.test.mts (spec 2.4, 2.5)'],
    ]);
  });

  it('leaves out the git files below a folder of the ignore list', async () => {
    const root = await tmpDir();
    await writeTree(root, {
      'launchwright.config.ts': 'export default {};\n',
      'apps/webmail/src/inbox.mts': '',
      'apps/webmail/src/inbox.test.ts': '',
      'apps/api/src/routes.mts': '',
      'apps/api/src/routes.test.mts': '',
    });
    await run('git', ['init', '-q'], { cwd: root });
    expect(checkTestAnatomy(root, 'project', { ignore: ['apps/webmail'] }).map((f) => f.file)).toEqual(['apps/api/src/routes.test.mts']);
  });
});

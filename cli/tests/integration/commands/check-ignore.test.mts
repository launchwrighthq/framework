// `lw check` with config key `check.ignore` in a git checkout, where the test anatomy reads the git file list.
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { reportProject } from '../../../src/commands/check.mts';
import { writeTree } from '../../support/file-tree.mts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=lw', '-c', 'user.email=lw@example.test', ...args], { cwd, stdio: 'pipe' });

describe('lw check with check.ignore', () => {
  it('passes a committed third-party app and a db statements folder that the list names', async () => {
    const root = await writeTree({
      'launchwright.config.ts': "export default { check: { ignore: ['apps/webmail', 'packages/db/src/statements'] } };\n",
      'apps/webmail/package.json': '{ "name": "webmail" }\n',
      'apps/webmail/src/inbox.mts': '',
      'apps/webmail/src/inbox.test.ts': '',
      'packages/db/src/statements/locks.mts': '',
    });
    git(root, 'init', '-q');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'init');
    const lines: string[] = [];
    await reportProject(root, (line) => lines.push(line), { branch: null });
    // The version check reports the missing VERSION; the anatomy has no finding.
    expect(lines).toContain('project anatomy: no findings');
  });
});

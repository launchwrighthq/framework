import { describe, expect, it } from 'vitest';
import { parseCommit, releaseNotes } from '../../../src/index.mts';
import { project } from '../../support/repo.mts';

const sha = (c: string): string => c.repeat(40);
const commits = [
  parseCommit(sha('a'), 'feat(api): add a route'),
  parseCommit(sha('b'), 'fix(kernel): keep the stamp'),
  parseCommit(sha('c'), 'fix(cli): print the plan'),
  parseCommit(sha('d'), 'chore(http): bump a tool'),
  parseCommit(sha('e'), 'feat: add the root VERSION'),
];

describe('releaseNotes', () => {
  it('writes one section at the top of the root changelog in the project layout', async () => {
    const root = await project('1.0.0', { 'CHANGELOG.md': '# Changelog\n\n## 1.0.0 (2026-11-01)\n' });
    const notes = releaseNotes(root, 'project', '1.1.0', '2026-11-20', commits.slice(0, 2));
    expect(notes.section).toBe('## 1.1.0 (2026-11-20)\n\n### Features\n- api: add a route (aaaaaaa)\n\n### Fixes\n- kernel: keep the stamp (bbbbbbb)\n\n');
    expect(notes.writes).toEqual([{ file: 'CHANGELOG.md', text: `# Changelog\n\n${notes.section}## 1.0.0 (2026-11-01)\n` }]);
  });

  it('writes one fixed line when no commit gets a changelog line', async () => {
    const root = await project('0.2.3', { 'CHANGELOG.md': '# Changelog\n', 'modules/harness/module.toml': 'name = "harness"\n' });
    const hidden = [parseCommit(sha('f'), 'chore(harness): pin a tool'), parseCommit(sha('9'), 'docs(cli): mark a guide')];
    for (const layout of ['project', 'framework'] as const) {
      const notes = releaseNotes(root, layout, '0.2.4', '2026-11-18', hidden);
      expect(notes.section).toBe('## 0.2.4 (2026-11-18)\n\nNo feature, fix or breaking change.\n\n');
      expect(notes.writes.map((w) => w.file)).toEqual(['CHANGELOG.md']);
    }
  });

  it('sends a module scope to its module changelog and the rest to the root section with a module table', async () => {
    const root = await project('0.1.0', {
      'CHANGELOG.md': '# Changelog\n\n## 0.1.0 (2026-11-12)\n',
      'modules/api/CHANGELOG.md': '# Changelog of `api`\n\nIntro.\n\n## 0.1.0 (2026-11-12)\n',
      'modules/kernel/module.toml': 'name = "kernel"\n',
      'modules/http/CHANGELOG.md': '# Changelog of `http`\n',
    });
    const notes = releaseNotes(root, 'framework', '0.2.0', '2026-11-20', commits);
    expect(notes.section).toBe(
      [
        '## 0.2.0 (2026-11-20)',
        '',
        '### Features',
        '- add the root VERSION (eeeeeee)',
        '',
        '### Fixes',
        '- cli: print the plan (ccccccc)',
        '',
        '| Module | Version | Changelog |',
        '|---|---|---|',
        '| `api` | 0.2.0 | [CHANGELOG.md](modules/api/CHANGELOG.md) |',
        '| `kernel` | 0.2.0 | [CHANGELOG.md](modules/kernel/CHANGELOG.md) |',
        '',
      ].join('\n'),
    );
    expect(notes.writes.map((w) => w.file)).toEqual(['CHANGELOG.md', 'modules/api/CHANGELOG.md', 'modules/kernel/CHANGELOG.md']);
    expect(notes.writes[1]?.text).toBe('# Changelog of `api`\n\nIntro.\n\n## 0.2.0 (2026-11-20)\n\n### Features\n- add a route (aaaaaaa)\n\n## 0.1.0 (2026-11-12)\n');
    expect(notes.writes[2]?.text).toBe('# Changelog of `kernel`\n\n## 0.2.0 (2026-11-20)\n\n### Fixes\n- keep the stamp (bbbbbbb)\n');
  });

  it('sends a comma scope to each module it names and keeps a part that names no module in the root section', async () => {
    const root = await project('0.3.0', {
      'CHANGELOG.md': '# Changelog\n',
      'modules/audit/module.toml': 'name = "audit"\n',
      'modules/storage/module.toml': 'name = "storage"\n',
      'modules/testing/module.toml': 'name = "testing"\n',
    });
    const multi = [
      parseCommit(sha('a'), 'feat(audit,storage)!: add the system actor'),
      parseCommit(sha('b'), 'fix(testing, cli): keep the plan'),
    ];
    const notes = releaseNotes(root, 'framework', '0.4.0', '2026-11-20', multi);
    expect(notes.writes.map((w) => w.file)).toEqual([
      'CHANGELOG.md',
      'modules/audit/CHANGELOG.md',
      'modules/storage/CHANGELOG.md',
      'modules/testing/CHANGELOG.md',
    ]);
    expect(notes.writes[1]?.text).toBe('# Changelog of `audit`\n\n## 0.4.0 (2026-11-20)\n\n### Breaking changes\n- add the system actor (aaaaaaa)\n');
    expect(notes.writes[2]?.text).toBe('# Changelog of `storage`\n\n## 0.4.0 (2026-11-20)\n\n### Breaking changes\n- add the system actor (aaaaaaa)\n');
    expect(notes.writes[3]?.text).toBe('# Changelog of `testing`\n\n## 0.4.0 (2026-11-20)\n\n### Fixes\n- keep the plan (bbbbbbb)\n');
    expect(notes.section).toBe(
      [
        '## 0.4.0 (2026-11-20)',
        '',
        '### Fixes',
        '- testing, cli: keep the plan (bbbbbbb)',
        '',
        '| Module | Version | Changelog |',
        '|---|---|---|',
        '| `audit` | 0.4.0 | [CHANGELOG.md](modules/audit/CHANGELOG.md) |',
        '| `storage` | 0.4.0 | [CHANGELOG.md](modules/storage/CHANGELOG.md) |',
        '| `testing` | 0.4.0 | [CHANGELOG.md](modules/testing/CHANGELOG.md) |',
        '',
      ].join('\n'),
    );
  });
});

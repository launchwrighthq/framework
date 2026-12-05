import { describe, expect, it } from 'vitest';
import { groupBlocks, insertSection, parseCommit, topVersion } from '../../../src/index.mts';

const sha = (c: string): string => c.repeat(40);

describe('groupBlocks', () => {
  it('writes the groups in order with the scope first and leaves the hidden types out', () => {
    const commits = [
      parseCommit(sha('c'), 'fix(client): keep the locale after a reload'),
      parseCommit(sha('a'), 'feat(api)!: remove the v1 export route'),
      parseCommit(sha('b'), 'feat(telegram): add the /version command'),
      parseCommit(sha('d'), 'perf: cache the menu'),
      parseCommit(sha('e'), 'chore: bump a tool'),
      parseCommit(sha('f'), 'docs(api): explain the route'),
    ];
    expect(groupBlocks(commits)).toBe(
      [
        '### Breaking changes',
        '- api: remove the v1 export route (aaaaaaa)',
        '',
        '### Features',
        '- telegram: add the /version command (bbbbbbb)',
        '',
        '### Fixes',
        '- client: keep the locale after a reload (ccccccc)',
        '',
        '### Other changes',
        '- cache the menu (ddddddd)',
        '',
        '',
      ].join('\n'),
    );
  });

  it('gives no text when every commit is hidden', () => {
    expect(groupBlocks([parseCommit(sha('a'), 'test: add a case'), parseCommit(sha('b'), 'ci: pin a runner')])).toBe('');
  });
});

describe('insertSection', () => {
  const section = '## 1.1.0 (2026-11-20)\n\n### Fixes\n- a fix (aaaaaaa)\n\n';

  it('puts the section after the title and before the previous one', () => {
    const before = '# Changelog\n\nIntro.\n\n## 1.0.0 (2026-11-01)\n\n- first\n';
    expect(insertSection(before, section)).toBe('# Changelog\n\nIntro.\n\n## 1.1.0 (2026-11-20)\n\n### Fixes\n- a fix (aaaaaaa)\n\n## 1.0.0 (2026-11-01)\n\n- first\n');
  });

  it('starts a changelog with a title when there is none or it has no section', () => {
    expect(insertSection(null, section)).toBe('# Changelog\n\n## 1.1.0 (2026-11-20)\n\n### Fixes\n- a fix (aaaaaaa)\n');
    expect(insertSection('# Changelog\n', section)).toBe('# Changelog\n\n## 1.1.0 (2026-11-20)\n\n### Fixes\n- a fix (aaaaaaa)\n');
  });

  it('dates a not released section of the same version and appends the new lines', () => {
    const before = '# Changelog of `api`\n\n## 1.1.0 (not released)\n\n- a hand line\n\n## 1.0.0 (2026-11-01)\n\n- first\n';
    expect(insertSection(before, section)).toBe(
      '# Changelog of `api`\n\n## 1.1.0 (2026-11-20)\n\n- a hand line\n\n### Fixes\n- a fix (aaaaaaa)\n\n## 1.0.0 (2026-11-01)\n\n- first\n',
    );
  });
});

describe('topVersion', () => {
  it('reads the first version heading and skips other headings', () => {
    expect(topVersion('# Changelog\n\n## Unreleased\n\n## [1.2.0] - 2026-01-01\n\n## 1.1.0\n')).toBe('1.2.0');
    expect(topVersion('# Changelog\n\n## 0.1.0 (not released)\n')).toBe('0.1.0');
    expect(topVersion('# Changelog\n')).toBeNull();
  });
});

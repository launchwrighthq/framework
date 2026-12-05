// The release notes of a framework tag.
import { describe, expect, it } from 'vitest';
import { releaseSection } from '../../../release/notes.mts';

const CHANGELOG = ['# Changelog', '', '## 0.2.0 (2026-11-20)', '', '### Features', '- kernel: add the stamp (a1b2c3d)', '', '## 0.1.0 (2026-11-12)', '', '- First version.', ''].join('\n');

describe('releaseSection', () => {
  it('gives the body of the version section without its heading', () => {
    expect(releaseSection(CHANGELOG, '0.2.0')).toBe('### Features\n- kernel: add the stamp (a1b2c3d)\n');
  });

  it('reads the last section up to the end of the file', () => {
    expect(releaseSection(CHANGELOG, '0.1.0')).toBe('- First version.\n');
  });

  it('refuses a version that has no section', () => {
    expect(() => releaseSection(CHANGELOG, '0.3.0')).toThrow('CHANGELOG.md has no section for 0.3.0');
  });

  it('refuses a version section with no line', () => {
    expect(() => releaseSection('## 0.4.0 (2026-12-01)\n\n## 0.3.0\n- x\n', '0.4.0')).toThrow('the 0.4.0 section of CHANGELOG.md is empty');
  });
});

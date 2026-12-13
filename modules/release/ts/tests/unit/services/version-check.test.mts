import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertVersion, checkVersion } from '../../../src/index.mts';
import { project, writeFiles } from '../../support/repo.mts';

describe('checkVersion', () => {
  it('passes a project whose copies and changelog agree with VERSION', async () => {
    const root = await project('1.4.0', { 'CHANGELOG.md': '# Changelog\n\n## 1.4.0 (2026-11-20)\n\n- a\n\n## 1.3.0 (2026-11-01)\n' });
    expect(checkVersion(root)).toEqual({ version: '1.4.0', copies: [{ file: 'package.json', kind: 'package.json', version: '1.4.0' }], findings: [] });
  });

  it.each([
    ['is missing', null, 'missing'],
    ['has two lines', '1.0.0\n1.1.0\n', 'lines'],
    ['is not semver', '1.0\n', 'semver'],
    ['holds build metadata', '1.0.0+42\n', 'semver'],
  ])('gives release.version.file when VERSION %s', async (_case, text, problem) => {
    const root = await project('1.0.0');
    if (text === null) rmSync(join(root, 'VERSION'));
    else writeFiles(root, { VERSION: text });
    const report = checkVersion(root);
    expect(report.version).toBeNull();
    expect(report.findings.map((f) => [f.code, f.file, f.context.problem])).toEqual([['release.version.file', 'VERSION', problem]]);
  });

  it('gives release.version.copy with the path and both values', async () => {
    const root = await project('1.4.0', { 'package.json': '{ "version": "1.4.0", "workspaces": ["apps/*"] }\n', 'apps/api/package.json': '{ "version": "1.3.9" }\n' });
    expect(checkVersion(root).findings).toEqual([
      {
        code: 'release.version.copy',
        file: 'apps/api/package.json',
        message: 'holds version 1.3.9; VERSION holds 1.4.0',
        context: { file: 'apps/api/package.json', copy: '1.3.9', version: '1.4.0' },
      },
    ]);
  });

  it('checks only the version fields that isCopy keeps', async () => {
    const root = await project('1.4.0', { 'package.json': '{ "version": "1.4.0", "workspaces": ["apps/*"] }\n', 'apps/api/package.json': '{ "version": "0.0.0" }\n' });
    const report = checkVersion(root, { isCopy: (c) => c.file !== 'apps/api/package.json' });
    expect([report.copies.map((c) => c.file), report.findings]).toEqual([['package.json'], []]);
  });

  it('gives release.version.copy for a source file that the sources option names', async () => {
    const root = await project('1.4.0', { 'src/demo/package.py': 'PACKAGE_VERSION = "1.3.9"\n' });
    const report = checkVersion(root, { sources: ['src/demo/package.py'] });
    expect(report.copies.map((c) => [c.file, c.kind])).toEqual([['package.json', 'package.json'], ['src/demo/package.py', 'source']]);
    expect(report.findings.map((f) => [f.code, f.file, f.message])).toEqual([['release.version.copy', 'src/demo/package.py', 'holds version 1.3.9; VERSION holds 1.4.0']]);
  });

  it('gives release.version.changelog when the top section names another version', async () => {
    const root = await project('1.4.0', { 'CHANGELOG.md': '# Changelog\n\n## 1.5.0 (2026-11-20)\n\n## 1.4.0 (2026-11-01)\n' });
    expect(checkVersion(root).findings.map((f) => [f.code, f.file, f.message])).toEqual([['release.version.changelog', 'CHANGELOG.md', 'the top version section is 1.5.0; VERSION holds 1.4.0']]);
  });

  it('accepts a changelog with a title and no section', async () => {
    const root = await project('0.1.0', { 'CHANGELOG.md': '# Changelog\n' });
    expect(checkVersion(root).findings).toEqual([]);
  });
});

describe('assertVersion', () => {
  it('throws the code of the first finding', async () => {
    const root = await project('1.4.0', { 'package.json': '{ "version": "1.0.0" }\n' });
    expect(() => assertVersion(root)).toThrow(expect.objectContaining({ code: 'release.version.copy' }));
  });
});

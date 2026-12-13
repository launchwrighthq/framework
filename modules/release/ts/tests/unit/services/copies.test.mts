import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findCopies, sourceCopies, writeCopies } from '../../../src/index.mts';
import { project } from '../../support/repo.mts';

const files = {
  'package.json': '{\n  "name": "demo",\n  "version": "1.0.0",\n  "workspaces": ["apps/*", "!apps/skip"],\n  "engines": { "node": ">=22" }\n}\n',
  'apps/api/package.json': '{ "name": "@demo/api", "version": "1.0.0", "dependencies": { "x": "^2.0.0" } }\n',
  'apps/web/package.json': '{ "name": "@demo/web", "private": true }\n',
  'apps/skip/package.json': '{ "name": "@demo/skip", "version": "9.9.9" }\n',
  'apps/mobile/package.json': '{ "name": "@demo/mobile", "version": "0.9.0" }\n',
  'apps/mobile/app.json': '{\n  "expo": {\n    "name": "demo",\n    "version": "0.9.0",\n    "plugins": [["x", { "version": "0.9.0" }]]\n  }\n}\n',
  'pyproject.toml': '[project]\nname = "demo"\nversion = "1.0.0"\n\n[tool.uv.workspace]\nmembers = ["services/*"]\n',
  'services/ai/pyproject.toml': '[tool.ruff]\nline-length = 100\n\n[project]\nname = "ai"\nversion = "1.0.0"\n',
  'services/ai/app.config.ts': "export default { name: 'x', version: '1.0.0' };\n",
};

describe('findCopies', () => {
  it('lists each manifest of the workspace that holds a version', async () => {
    const root = await project('1.0.0', files);
    expect(findCopies(root).map((c) => [c.file, c.kind, c.version])).toEqual([
      ['package.json', 'package.json', '1.0.0'],
      ['pyproject.toml', 'pyproject.toml', '1.0.0'],
      ['apps/api/package.json', 'package.json', '1.0.0'],
      ['apps/mobile/package.json', 'package.json', '0.9.0'],
      ['apps/mobile/app.json', 'expo', '0.9.0'],
      ['services/ai/pyproject.toml', 'pyproject.toml', '1.0.0'],
      ['services/ai/app.config.ts', 'expo', '1.0.0'],
    ]);
  });

  it('reads the packages of a pnpm workspace file', async () => {
    const root = await project('1.0.0', {
      'pnpm-workspace.yaml': "packages:\n  - 'tools'\n  - modules/*/ts # every module\n\nallowBuilds:\n  esbuild: true\n",
      'tools/package.json': '{ "version": "1.0.0" }\n',
      'modules/a/ts/package.json': '{ "version": "1.0.0" }\n',
    });
    expect(findCopies(root).map((c) => c.file)).toEqual(['package.json', 'modules/a/ts/package.json', 'tools/package.json']);
  });
});

describe('sourceCopies', () => {
  it('reads the version line of each named source file', async () => {
    const root = await project('1.0.0', { 'services/ai/src/ai/package.py': '"""The version."""\n\nPACKAGE_VERSION = "1.0.0"\n' });
    expect(sourceCopies(root, ['services/ai/src/ai/package.py'])).toEqual([{ file: 'services/ai/src/ai/package.py', kind: 'source', version: '1.0.0' }]);
  });

  it('refuses a named source file without a version line', async () => {
    const root = await project('1.0.0', { 'version.py': 'NAME = "demo"\n' });
    expect(() => sourceCopies(root, ['version.py'])).toThrow(expect.objectContaining({ code: 'release.version.copy', context: { file: 'version.py' } }));
  });

  it('refuses a named source file that does not exist', async () => {
    const root = await project('1.0.0');
    expect(() => sourceCopies(root, ['version.py'])).toThrow(expect.objectContaining({ code: 'release.version.copy', context: { file: 'version.py' } }));
  });
});

describe('writeCopies', () => {
  it('changes only the version line of a source copy', async () => {
    const text = '"""The version."""\n\nPACKAGE_VERSION = "1.0.0"\nOTHER = "1.0.0"\n';
    const root = await project('1.0.0', { 'package.py': text });
    expect(writeCopies(root, sourceCopies(root, ['package.py']), '1.1.0')).toEqual(['package.py']);
    expect(readFileSync(join(root, 'package.py'), 'utf8')).toBe(text.replace('PACKAGE_VERSION = "1.0.0"', 'PACKAGE_VERSION = "1.1.0"'));
  });

  it('changes only the version of each copy and keeps the rest of the bytes', async () => {
    const root = await project('1.0.0', files);
    const changed = writeCopies(root, findCopies(root), '1.1.0');
    expect(changed).toEqual(['package.json', 'pyproject.toml', 'apps/api/package.json', 'apps/mobile/package.json', 'apps/mobile/app.json', 'services/ai/pyproject.toml', 'services/ai/app.config.ts']);
    const read = (f: string): string => readFileSync(join(root, f), 'utf8');
    expect(read('package.json')).toBe(files['package.json'].replace('"1.0.0"', '"1.1.0"'));
    expect(read('apps/mobile/app.json')).toBe(files['apps/mobile/app.json'].replace('"version": "0.9.0",', '"version": "1.1.0",'));
    expect(read('services/ai/pyproject.toml')).toBe(files['services/ai/pyproject.toml'].replace('"1.0.0"', '"1.1.0"'));
    expect(read('services/ai/app.config.ts')).toBe("export default { name: 'x', version: '1.1.0' };\n");
    expect(findCopies(root).every((c) => c.version === '1.1.0')).toBe(true);
  });
});

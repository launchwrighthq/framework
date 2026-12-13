// The release version of tools/release/pack.mjs and the exports of a compiled package.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { COMPILED, compiledEntries, compiledExports, defaultVersion, PackError, pinPyproject, pyprojectVersion, releaseManifest, ROOT } from '../../../release/pack.mjs';

async function rootWith(files: Record<string, string>): Promise<string> {
  const root = await tmpDir();
  for (const [file, text] of Object.entries(files)) await writeFile(join(root, file), text);
  return root;
}

describe('defaultVersion', () => {
  it('reads the version from the root VERSION file', async () => {
    const root = await rootWith({ VERSION: '1.4.0\n', 'package.json': '{ "version": "9.9.9" }\n' });
    expect(defaultVersion(root)).toBe('1.4.0');
  });

  it('refuses a VERSION file with two lines', async () => {
    const root = await rootWith({ VERSION: '1.4.0\n1.5.0\n' });
    expect(() => defaultVersion(root)).toThrow(PackError);
  });

  it('refuses a root without a VERSION file', async () => {
    const root = await rootWith({});
    expect(() => defaultVersion(root)).toThrow(`cannot read ${join(root, 'VERSION')}`);
  });
});

describe('releaseManifest', () => {
  it('writes the release version over the 0.0.0 of the repository manifest', () => {
    const own = { name: '@launchwrighthq/demo', version: '0.0.0', dependencies: { '@launchwrighthq/kernel': 'workspace:*', zod: '^4.0.0' } };
    const out = releaseManifest(own, { module: 'demo', version: '1.4.0', files: ['src'] });
    expect([out.version, out.dependencies]).toEqual(['1.4.0', { '@launchwrighthq/kernel': '1.4.0', zod: '^4.0.0' }]);
  });
});

describe('compiledEntries', () => {
  it('compiles every export of each compiled module, so no subpath of it loads source', async () => {
    for (const module of COMPILED) {
      const own = JSON.parse(await readFile(join(ROOT, 'modules', module, 'ts', 'package.json'), 'utf8')) as { exports: Record<string, string> };
      const exportsField = compiledExports(compiledEntries(own.exports)) as Record<string, { import: { default: string }; require: { default: string } }>;
      expect(Object.keys(exportsField)).toEqual(Object.keys(own.exports));
      for (const entry of Object.values(exportsField)) {
        expect([entry.import.default, entry.require.default]).toEqual([expect.stringMatching(/^\.\/dist\/.+\.mjs$/), expect.stringMatching(/^\.\/dist\/.+\.cjs$/)]);
      }
    }
  });

  it('names each entry after its subpath', () => {
    expect(compiledEntries({ '.': './src/index.mts', './store/testing': './src/store/testing/index.mts' })).toEqual([
      { entry: 'index', key: '.', source: 'src/index.mts' },
      { entry: 'store/testing', key: './store/testing', source: 'src/store/testing/index.mts' },
    ]);
  });

  it('refuses an export that names no single source file', () => {
    expect(() => compiledEntries({ '.': { import: './dist/index.mjs' } })).toThrow(PackError);
  });
});

describe('pinPyproject', () => {
  const text = [
    '[project]',
    'name = "launchwright-plant"',
    'version = "0.0.0"',
    'dependencies = ["launchwright-kernel", "launchwright-db[pg]>=0.1", "httpx>=0.28"]',
    '',
    '[project.optional-dependencies]',
    "cache = [\"launchwright-cache; python_version >= '3.12'\"]",
    '',
    '[tool.uv.sources]',
    'launchwright-kernel = { workspace = true }',
    '',
    '[tool.hatch.build.targets.wheel]',
    'packages = ["src/launchwright"]',
    '',
    '[tool.demo]',
    'version = "9.9.9"',
    '',
  ].join('\n');

  it('writes the release version over the 0.0.0 of the project table and leaves other tables alone', () => {
    const pinned = pinPyproject(text, '1.4.0');
    expect(pyprojectVersion(pinned)).toBe('1.4.0');
    expect(pinned).toContain('[tool.demo]\nversion = "9.9.9"');
  });

  it('refuses a pyproject whose project table has no version', () => {
    expect(() => pinPyproject('[project]\nname = "launchwright-plant"\n', '1.4.0')).toThrow(PackError);
  });

  it('pins each sibling requirement to the release version and keeps its extras and marker', () => {
    const pinned = pinPyproject(text, '1.4.0');
    expect(pinned).toContain('dependencies = ["launchwright-kernel==1.4.0", "launchwright-db[pg]==1.4.0", "httpx>=0.28"]');
    expect(pinned).toContain("cache = [\"launchwright-cache==1.4.0 ; python_version >= '3.12'\"]");
    expect(pinned).toContain('name = "launchwright-plant"');
  });

  it('drops the workspace sources table and keeps the next table', () => {
    const pinned = pinPyproject(text, '1.4.0');
    expect(pinned).not.toContain('[tool.uv.sources]');
    expect(pinned).toContain('[tool.hatch.build.targets.wheel]\npackages = ["src/launchwright"]');
  });
});

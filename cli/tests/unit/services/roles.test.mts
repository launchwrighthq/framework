import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { readModuleManifest } from '../../../src/registry.mts';
import { checkRoles, pythonExports, tsExports } from '../../../src/services/roles.mts';

/** A module folder `feed` with these files, checked by the role guard. */
async function roleFindings(files: Record<string, string>): Promise<Array<[string, string, string]>> {
  const dir = join(await tmpDir(), 'feed');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  const findings = await checkRoles(dir, await readModuleManifest(dir));
  return findings.map((f) => [f.file, f.rule, f.message]);
}

const PY_INIT = 'py/src/launchwright/feed/__init__.py';

describe('checkRoles', () => {
  it('refuses a manifest with no role', async () => {
    expect(await roleFindings({ 'module.toml': 'name = "feed"\nlanguages = ["ts"]\n' })).toEqual([
      ['module.toml', 'module.role.invalid', 'module feed: module.toml has no role; set role = "shared", "ts" or "py"'],
    ]);
  });

  it('refuses a role outside shared, ts and py', async () => {
    expect(await roleFindings({ 'module.toml': 'name = "feed"\nrole = "go"\nlanguages = ["ts"]\n' })).toEqual([
      ['module.toml', 'module.role.invalid', 'module feed: module.toml has role "go"; set role = "shared", "ts" or "py"'],
    ]);
  });

  it('refuses a surface key that names no language', async () => {
    expect(await roleFindings({ 'module.toml': 'name = "feed"\nrole = "ts"\nlanguages = ["ts"]\n\n[surface]\ngo = ["x"]\n' })).toEqual([
      ['module.toml', 'module.role.invalid', 'module feed: [surface] key go is not "ts" or "py"'],
    ]);
  });

  it('refuses a py folder of a ts module with no Python surface', async () => {
    expect(await roleFindings({ 'module.toml': 'name = "feed"\nrole = "ts"\nlanguages = ["ts"]\n', [PY_INIT]: '' })).toEqual([
      ['py/', 'module.role.runtime', 'module feed: role "ts" has a py/ folder and no surface.py; delete py/, or list its names in [surface] py = [...]'],
    ]);
  });

  it('refuses a ts folder of a py module with no TS surface', async () => {
    const findings = await roleFindings({ 'module.toml': 'name = "feed"\nrole = "py"\nlanguages = ["py"]\n', 'ts/src/index.mts': '' });
    expect(findings.map(([file, rule]) => [file, rule])).toEqual([['ts/', 'module.role.runtime']]);
  });

  it('refuses languages that disagree with the role and the surface', async () => {
    expect(await roleFindings({ 'module.toml': 'name = "feed"\nrole = "ts"\nlanguages = ["ts", "py"]\n' })).toEqual([
      ['module.toml', 'module.role.languages', 'module feed: languages = ["ts","py"] disagrees with role "ts"; set languages = ["ts"]'],
    ]);
  });

  it('refuses a surface on a shared module', async () => {
    const findings = await roleFindings({ 'module.toml': 'name = "feed"\nrole = "shared"\nlanguages = ["ts", "py"]\n\n[surface]\npy = ["x"]\n' });
    expect(findings.map(([file, rule]) => [file, rule])).toEqual([['module.toml', 'module.role.languages']]);
  });

  it('refuses a Python export that the surface does not list', async () => {
    const manifest = 'name = "feed"\nrole = "ts"\nlanguages = ["ts", "py"]\n\n[surface]\npy = ["verify_session"]\n';
    const init = 'from launchwright.feed.services import create_user, verify_session\n\n__all__ = ["create_user", "verify_session"]\n';
    expect(await roleFindings({ 'module.toml': manifest, [PY_INIT]: init })).toEqual([
      [PY_INIT, 'module.surface.export', `module feed: ${PY_INIT} exports create_user, which surface.py does not list; add it to [surface] py or stop exporting it`],
    ]);
  });

  it('refuses a TS export of any exports entry that the surface does not list', async () => {
    const manifest = 'name = "feed"\nrole = "py"\nlanguages = ["ts", "py"]\n\n[surface]\nts = ["FEED_KINDS", "FeedPayload"]\n';
    const pkg = JSON.stringify({ exports: { '.': './src/index.mts', './schema': { import: './src/schema.mts' }, './data': './data.json' } });
    const findings = await roleFindings({
      'module.toml': manifest,
      'ts/package.json': pkg,
      'ts/src/index.mts': "export const FEED_KINDS = ['feed.fetch'];\nexport type { FeedPayload } from './types.mts';\nexport * from './services/run.mts';\n",
      'ts/src/services/run.mts': 'export async function runFeed(): Promise<void> {}\n',
      'ts/src/schema.mts': 'export const feedRows = {};\n',
    });
    expect(findings.map(([file, rule, message]) => [file, rule, message.split(',')[0]])).toEqual([
      ['ts/src/services/run.mts', 'module.surface.export', 'module feed: ts/src/index.mts exports runFeed'],
      ['ts/src/schema.mts', 'module.surface.export', 'module feed: ts/src/schema.mts exports feedRows'],
    ]);
  });

  it('refuses a driver kind of a shared module in one language only', async () => {
    const findings = await roleFindings({
      'module.toml': 'name = "feed"\nrole = "shared"\nlanguages = ["ts", "py"]\n',
      'ts/src/drivers/store/fake.mts': '',
      'ts/src/drivers/second-factor/fake.mts': '',
      'py/src/launchwright/feed/drivers/second_factor/fake.py': '',
    });
    expect(findings).toEqual([
      [
        'module.toml',
        'module.shared.driver',
        'module feed: driver kind store is in ts only; add it to the py side, or list it in [runtime-only] as store = "<why only ts runs it>"',
      ],
    ]);
  });

  it('accepts a one-language driver kind that runtime-only lists with a reason', async () => {
    const findings = await roleFindings({
      'module.toml': 'name = "feed"\nrole = "shared"\nlanguages = ["ts", "py"]\n\n[runtime-only]\nstore = "Only the TS boot reads the store."\n',
      'ts/src/drivers/store/fake.mts': '',
      [PY_INIT]: '',
    });
    expect(findings).toEqual([]);
  });

  it('refuses a runtime-only entry with an empty reason', async () => {
    const findings = await roleFindings({
      'module.toml': 'name = "feed"\nrole = "shared"\nlanguages = ["ts", "py"]\n\n[runtime-only]\nstore = " "\n',
      'ts/src/drivers/store/fake.mts': '',
    });
    expect(findings.map(([file, rule]) => [file, rule])).toEqual([['module.toml', 'module.shared.driver']]);
  });
});

describe('pythonExports', () => {
  it('reads the public top-level names when no __all__ exists', () => {
    const text = 'from a.b import (x, y as z, _hidden)\nimport os\n\nLIMIT = 3\n_SECRET = 1\n\ndef run():\n    inner = 1\n\nclass Box:\n    pass\n';
    expect(pythonExports(text).sort()).toEqual(['Box', 'LIMIT', 'run', 'x', 'z']);
  });
});

describe('tsExports', () => {
  it('reads declarations, export lists and star exports', () => {
    const text = [
      '// export const hidden = 1;',
      'export interface Shape {}',
      'export default function make() {}',
      'export { a, type B, c as d };',
      "export * as ns from './ns.mts';",
      "export * from './more.mts';",
    ].join('\n');
    expect(tsExports(text)).toEqual({ names: ['Shape', 'default', 'a', 'B', 'd', 'ns'], star: ['./more.mts'] });
  });
});

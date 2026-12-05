import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { harnessConfig } from '../../../src/config.mts';
import { fillPlaceholders, readModuleManifest, readModuleManifests, stageManifest, templateSections, templateValues } from '../../../src/services/manifests.mts';

async function write(root: string, path: string, text: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text, { mode });
}

/** A module `demo` with a hook, a rule and a skill whose text names config values. */
async function demoModule(): Promise<string> {
  const dir = join(await tmpDir(), 'demo');
  await write(
    dir,
    'harness.toml',
    [
      '[[hook]]',
      'id = "demo-guard"',
      'summary = "Demo guard"',
      'events = ["PreToolUse"]',
      'matcher = "Bash"',
      'script = "assets/hooks/guard.sh"',
      'files = ["assets/hooks/lib.sh"]',
      '',
      '[[rule]]',
      'id = "demo"',
      'summary = "Demo rule"',
      'file = "assets/rules/demo.md"',
      '',
      '[[skill]]',
      'id = "lw-demo"',
      'dir = "assets/skills/lw-demo"',
      '',
    ].join('\n'),
  );
  await write(dir, 'assets/hooks/guard.sh', 'echo {{lw:baseBranch}}\n', 0o755);
  await write(dir, 'assets/hooks/lib.sh', 'true\n');
  await write(dir, 'assets/rules/demo.md', '# Demo\n\nTests stop after {{lw:demo.timeout}} s on {{lw:baseBranch}}.\n');
  await write(dir, 'assets/skills/lw-demo/SKILL.md', '---\nname: lw-demo\n---\nRun `{{lw:harness.testCommand}}`.\n');
  await write(dir, 'assets/skills/lw-demo/run.py', 'print("{{lw:baseBranch}}")\n');
  return dir;
}

describe('templateValues', () => {
  const values = templateValues(harnessConfig.parse({ baseBranch: 'trunk' }), { demo: { timeout: 60, list: [1] } });

  it('gives a plain harness key, a dotted harness key and a value of another section', () => {
    expect([values('baseBranch'), values('harness.testCommand'), values('demo.timeout')]).toEqual(['trunk', 'lw test', 60]);
  });

  it('gives nothing for a plain key outside the plain set or a missing value', () => {
    expect([values('testCommand'), values('demo.nope'), values('other.x')]).toEqual([undefined, undefined, undefined]);
  });
});

describe('fillPlaceholders', () => {
  const values = templateValues(harnessConfig.parse({}), { demo: { timeout: 60, list: [1] } });

  it('puts each value in the text', () => {
    expect(fillPlaceholders('{{lw:baseBranch}} after {{lw:demo.timeout}} s', values, 'f.md')).toBe('main after 60 s');
  });

  it('names the file and the placeholder that has no text value', () => {
    expect(() => fillPlaceholders('{{lw:demo.nope}}', values, 'f.md')).toThrow('f.md uses {{lw:demo.nope}}, which is not a config value');
    expect(() => fillPlaceholders('{{lw:demo.list}}', values, 'f.md')).toThrow('f.md uses {{lw:demo.list}}, which is a list or an object; name one text value in it');
  });
});

describe('readModuleManifest', () => {
  it('lists the files of the manifest and marks rule text and skill Markdown as templates', async () => {
    const dir = await demoModule();
    const m = readModuleManifest('demo', dir);
    expect(m?.files).toEqual(['assets/hooks/guard.sh', 'assets/hooks/lib.sh', 'assets/rules/demo.md', 'assets/skills/lw-demo/SKILL.md', 'assets/skills/lw-demo/run.py']);
    expect([...(m?.templates ?? [])]).toEqual(['assets/rules/demo.md', 'assets/skills/lw-demo/SKILL.md']);
    expect(templateSections(m === null ? [] : [m])).toEqual(['demo']);
  });

  it('makes a manifest of the skill list in module.toml', async () => {
    const dir = join(await tmpDir(), 'ops');
    await write(dir, 'module.toml', 'name = "ops"\n\n[contributes]\nharness = ["skills/lw-infra-cost"]\n');
    await write(dir, 'harness/skills/lw-infra-cost/SKILL.md', '---\nname: lw-infra-cost\n---\n');
    const m = readModuleManifest('ops', dir);
    expect(m?.text).toBe('[[skill]]\nid = "lw-infra-cost"\ndir = "harness/skills/lw-infra-cost"\n');
    expect(m?.files).toEqual(['harness/skills/lw-infra-cost/SKILL.md']);
  });

  it('gives null for a module with no manifest and sorts the others by name', async () => {
    const base = await tmpDir();
    await write(base, 'plain/module.toml', 'name = "plain"\n');
    const demo = await demoModule();
    expect(readModuleManifests([{ name: 'plain', dir: join(base, 'plain') }, { name: 'demo', dir: demo }]).map((m) => m.module)).toEqual(['demo']);
  });

  it('refuses a path outside the module folder and a missing file', async () => {
    const dir = join(await tmpDir(), 'bad');
    await write(dir, 'harness.toml', '[[rule]]\nid = "r"\nsummary = "s"\nfile = "../r.md"\n');
    expect(() => readModuleManifest('bad', dir)).toThrow('../r.md must stay inside the module folder');
    await write(dir, 'harness.toml', '[[rule]]\nid = "r"\nsummary = "s"\nfile = "r.md"\n');
    expect(() => readModuleManifest('bad', dir)).toThrow('r.md does not exist');
  });
});

describe('stageManifest', () => {
  it('copies the files with their mode and fills the templates only', async () => {
    const dir = await demoModule();
    const m = readModuleManifest('demo', dir);
    if (m === null) throw new Error('the demo module has a manifest');
    const stage = await tmpDir();
    const values = templateValues(harnessConfig.parse({ baseBranch: 'trunk' }), { demo: { timeout: 60 } });
    expect(stageManifest(m, values, stage)).toBe(join(stage, 'demo', 'harness.toml'));
    const read = (path: string): Promise<string> => readFile(join(stage, 'demo', path), 'utf8');
    expect(await read('harness.toml')).toBe(m.text);
    expect(await read('assets/rules/demo.md')).toBe('# Demo\n\nTests stop after 60 s on trunk.\n');
    expect(await read('assets/skills/lw-demo/SKILL.md')).toBe('---\nname: lw-demo\n---\nRun `lw test`.\n');
    expect(await read('assets/hooks/guard.sh')).toBe('echo {{lw:baseBranch}}\n');
    expect(await read('assets/skills/lw-demo/run.py')).toBe('print("{{lw:baseBranch}}")\n');
    expect((await stat(join(stage, 'demo', 'assets/hooks/guard.sh'))).mode & 0o111).not.toBe(0);
  });
});

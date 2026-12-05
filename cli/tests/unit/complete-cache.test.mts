import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { completeFromCache, readTree, TREE_FILE, treeKey, writeTree } from '../../src/complete-cache.mts';
import { complete } from '../../src/complete.mts';
import type { CommandSpec } from '../../src/registry.mts';

const specs: CommandSpec[] = [
  {
    name: 'db migrate',
    summary: 'Apply the migrations',
    options: [{ flags: '--env <name>', summary: 'the environment', choices: async () => ['local', 'production'] }],
    run: async () => 0,
  },
  { name: 'dev', summary: 'Run the surfaces', args: [{ name: 'surfaces', summary: 'surfaces', variadic: true, choices: async () => ['api', 'web'] }], run: async () => 0 },
];

async function project(): Promise<{ root: string; entry: string }> {
  const root = await mkdtemp(join(tmpdir(), 'lw-complete-'));
  await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
  await writeFile(join(root, 'package.json'), '{"name":"p"}\n');
  const entry = join(root, 'entry.mjs');
  await writeFile(entry, '\n');
  return { root, entry };
}

describe('the completion cache', () => {
  it('answers like the full tree while its key matches, with the choice lists resolved', async () => {
    const { root, entry } = await project();
    expect(await completeFromCache(['db', 'migrate', '--env', ''], root, entry)).toBeNull();
    await writeTree(root, treeKey(root, entry), specs);
    for (const words of [['db', ''], ['db', 'migrate', '--env', ''], ['dev', ''], ['']]) {
      expect(await completeFromCache(['--', ...words], root, entry)).toBe(await complete(specs, words));
    }
    expect(await completeFromCache(['dev', ''], root, entry)).toContain('web');
  });

  it('misses when a source file or the entry file changes', async () => {
    const { root, entry } = await project();
    const key = treeKey(root, entry);
    await writeTree(root, key, specs);
    await writeFile(join(root, 'package.json'), '{"name":"p","dependencies":{"x":"1"}}\n');
    expect(treeKey(root, entry)).not.toBe(key);
    expect(readTree(root, treeKey(root, entry))).toBeNull();
    await writeTree(root, treeKey(root, entry), specs);
    await writeFile(entry, '// a new build\n');
    expect(readTree(root, treeKey(root, entry))).toBeNull();
    await writeFile(join(root, 'env.toml'), '[environments.staging]\n');
    expect(treeKey(root, entry)).not.toBe(key);
  });

  it('treats a broken cache file as a miss', async () => {
    const { root, entry } = await project();
    await writeTree(root, treeKey(root, entry), specs);
    expect(JSON.parse(await readFile(join(root, TREE_FILE), 'utf8')).specs).toHaveLength(2);
    await writeFile(join(root, TREE_FILE), '{"key":');
    expect(readTree(root, treeKey(root, entry))).toBeNull();
  });

  it('answers nothing outside a project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-complete-'));
    expect(await completeFromCache(['db', ''], dir, join(dir, 'entry.mjs'))).toBeNull();
  });
});

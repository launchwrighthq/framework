import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { lockSet } from '../../../src/services/locked.mts';
import { LOCK_FILE, mergeSets, readLock, renderLock, writeLock } from '../../../src/services/lockfile.mts';

/** The fixture folder acts as a repository: `data/` is the set, `assets.lock` its lock. The weights module reads the same file. */
const FIXTURES = fileURLToPath(new URL('../../../../fixtures', import.meta.url));

describe('renderLock', () => {
  it('writes the fixture lock for the fixture files byte for byte', async () => {
    const { locked } = await lockSet(FIXTURES, 'sample', { paths: ['data'], store: 'seed' }, new Set());
    expect(renderLock([locked])).toBe(await readFile(join(FIXTURES, LOCK_FILE), 'utf8'));
  });

  it('escapes quotes, backslashes and control characters as the weights writer does', () => {
    const text = renderLock([{ name: 'odd', source: 'assets:a"b\\c\u0001', files: [{ path: 'p', size: 1, sha256: 'a'.repeat(64) }], meta: { 'role key': 'x', tags: ['a', 2, true] } }]);
    expect(text.split('\n').slice(5, 7)).toEqual(['source = "assets:a\\"b\\\\c\\u0001"', 'meta = { "role key" = "x", tags = ["a", 2, true] }']);
  });
});

describe('readLock', () => {
  it('reads back the sets of the fixture lock', async () => {
    const [sample] = await readLock(FIXTURES);
    expect(sample?.files.map((f) => [f.path, f.size])).toEqual([['data/empty.bin', 0], ['data/hello.txt', 6], ['data/nested/numbers.csv', 21]]);
  });

  it('refuses a lock of another version and names the file', async () => {
    const root = await tmpDir();
    await writeFile(join(root, LOCK_FILE), 'version = 2\n');
    await expect(readLock(root)).rejects.toMatchObject({ code: 'assets.lock.invalid', message: `${join(root, LOCK_FILE)} has 1 problems: version must be 1` });
  });
});

describe('mergeSets', () => {
  it('replaces the set of a fresh name and keeps every other set', async () => {
    const root = await tmpDir();
    const file = { path: 'p', size: 1, sha256: 'b'.repeat(64) };
    await writeLock(root, [{ name: 'gpu', source: 'hf:org/model@abc', files: [file] }, { name: 'seed', source: 'assets:old', files: [file] }]);
    const merged = mergeSets(await readLock(root), [{ name: 'seed', source: 'assets:new', files: [file] }]);
    expect(merged.map((s) => `${s.name} ${s.source}`)).toEqual(['gpu hf:org/model@abc', 'seed assets:new']);
  });
});

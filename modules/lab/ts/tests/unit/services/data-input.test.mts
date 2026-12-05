import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathKind, sha256 } from '@launchwrighthq/kernel/fs';
import { describe, expect, it } from 'vitest';
import { loadDataInput, stageStoredInput } from '../../../src/services/data-input.mts';
import { labProject } from '../../support/lab-project.mts';

const STORED = '[{"id":1}]';

function reader(store: Record<string, string>): (key: string) => Promise<Uint8Array> {
  return async (key) => Buffer.from(store[key] ?? '');
}

describe('loadDataInput', () => {
  it('parses json and jsonl files and keeps csv as text', async () => {
    const root = await labProject({
      'lab/rank/input/a.json': { n: 1 },
      'lab/rank/input/b.jsonl': '{"x":1}\n{"x":2}\n',
      'lab/rank/input/c.csv': 'x,y\n1,2\n',
    });
    expect(await loadDataInput(join(root, 'lab/rank'))).toEqual({ 'a.json': { n: 1 }, 'b.jsonl': [{ x: 1 }, { x: 2 }], 'c.csv': 'x,y\n1,2\n' });
  });

  it('reads input.json keys through the reader and checks their sha256', async () => {
    const root = await labProject({ 'lab/rank/input.json': { 'events.json': { key: 'lab/events.json', sha256: sha256(STORED) } } });
    expect(await loadDataInput(join(root, 'lab/rank'), reader({ 'lab/events.json': STORED }))).toEqual({ 'events.json': [{ id: 1 }] });
  });

  it('refuses a stored input whose bytes differ from its sha256', async () => {
    const root = await labProject({ 'lab/rank/input.json': { 'events.json': { key: 'lab/events.json', sha256: sha256(STORED) } } });
    await expect(loadDataInput(join(root, 'lab/rank'), reader({ 'lab/events.json': '[]' }))).rejects.toMatchObject({ code: 'lab.input.hash' });
  });

  it('refuses storage keys when the run has no reader', async () => {
    const root = await labProject({ 'lab/rank/input.json': { 'events.json': { key: 'k', sha256: sha256(STORED) } } });
    await expect(loadDataInput(join(root, 'lab/rank'))).rejects.toMatchObject({ code: 'lab.input.reader' });
  });
});

describe('stageStoredInput', () => {
  it('copies each key once into a temporary folder and removes the folder', async () => {
    const root = await labProject({
      'lab/rank/input.json': { 'a.json': { key: 'lab/events.json', sha256: sha256(STORED) }, 'b.json': { key: 'lab/events.json', sha256: sha256(STORED) } },
    });
    const staged = await stageStoredInput(join(root, 'lab/rank'), reader({ 'lab/events.json': STORED }));
    const file = staged?.files['lab/events.json'] as string;
    expect(Object.keys(staged?.files ?? {})).toEqual(['lab/events.json']);
    expect(await readFile(file, 'utf8')).toBe(STORED);
    await staged?.remove();
    expect(await pathKind(dirname(file))).toBe('missing');
  });

  it('gives null for an experiment without input.json', async () => {
    const root = await labProject({ 'lab/rank/input/a.json': { n: 1 } });
    expect(await stageStoredInput(join(root, 'lab/rank'), reader({}))).toBeNull();
  });
});

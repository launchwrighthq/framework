import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseImported, readGroups } from '../../../src/index.mts';
import { IMPORTED } from '../../support/imported-schema.mts';

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function groupFile(content: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-groups-'));
  dirs.push(dir);
  const path = join(dir, 'groups.json');
  await writeFile(path, content);
  return path;
}

describe('parseImported', () => {
  it('reads the importer output of the import format', () => {
    expect(parseImported(JSON.stringify(IMPORTED))).toEqual(IMPORTED);
  });

  it('refuses text that is not the import format', () => {
    expect(() => parseImported('Traceback (most recent call last)')).toThrow(expect.objectContaining({ code: 'db.import.output' }));
    expect(() => parseImported('{"tables": [{"name": "x"}]}')).toThrow(expect.objectContaining({ code: 'db.import.output' }));
  });
});

describe('readGroups', () => {
  it('gives the group of each table in the map file', async () => {
    const groups = await readGroups(await groupFile('{"catalog": ["orgs", "products"], "billing": ["invoices"]}'));
    expect([...groups]).toEqual([
      ['orgs', 'catalog'],
      ['products', 'catalog'],
      ['invoices', 'billing'],
    ]);
  });

  it('refuses a table in two groups and a bad group name', async () => {
    await expect(readGroups(await groupFile('{"a": ["orgs"], "b": ["orgs"]}'))).rejects.toMatchObject({ code: 'db.import.groups' });
    await expect(readGroups(await groupFile('{"Bad Name": ["orgs"]}'))).rejects.toMatchObject({ code: 'db.import.groups' });
  });
});

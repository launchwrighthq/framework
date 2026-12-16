// The fixture folder of an example: the JSON files that `lw example record` writes.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { readExampleFixtures } from '../../../../src/example/index.mts';

const ME = { method: 'GET', path: '/v1/console/me', query: '', status: 200, body: { permissions: ['console.enter'] } };
const USERS = { method: 'GET', path: '/v1/console/users', query: '', status: 200, body: { rows: [] } };

describe('readExampleFixtures', () => {
  it('reads each JSON file of the folder in file name order', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'GET__v1__console__users.json'), `${JSON.stringify(USERS)}\n`);
    await writeFile(join(dir, 'GET__v1__console__me.json'), `${JSON.stringify(ME)}\n`);
    await writeFile(join(dir, 'notes.txt'), 'not a fixture');
    expect(await readExampleFixtures(dir)).toEqual([ME, USERS]);
  });

  it('refuses a folder with no fixture and names the record command', async () => {
    await expect(readExampleFixtures(await tmpDir())).rejects.toMatchObject({ code: 'console.example.fixtures', message: expect.stringContaining('lw example record') });
  });

  it('refuses a missing folder with its cause', async () => {
    const dir = join(await tmpDir(), 'missing');
    await expect(readExampleFixtures(dir)).rejects.toMatchObject({ code: 'console.example.fixtures', cause: expect.objectContaining({ code: 'ENOENT' }) });
  });

  it('refuses a file that is not JSON and names it', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'GET__broken.json'), '{ no');
    await expect(readExampleFixtures(dir)).rejects.toMatchObject({ code: 'console.example.fixtures', message: expect.stringContaining('GET__broken.json') });
  });

  it('refuses a fixture of the wrong shape with the code of http', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'GET__x.json'), JSON.stringify({ method: 'GET' }));
    await expect(readExampleFixtures(dir)).rejects.toMatchObject({ code: 'http.demo.fixture' });
  });
});

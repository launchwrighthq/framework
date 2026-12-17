import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '../../../src/testing/index.mts';
import { beforeEach, describe, expect, it } from 'vitest';
import { hashFile, looksSecret, pathKind, pathKindSync, readJsonOrNull, readTextOrNull, readTextOrNullSync, readTomlOrNull, sha256 } from '../../../src/services/fs.mts';

let dir: string;

beforeEach(async () => {
  dir = await tmpDir();
  await mkdir(join(dir, 'sub'));
  await writeFile(join(dir, 'a.txt'), 'hello');
  await writeFile(join(dir, 'a.json'), '{"n":1}');
  await writeFile(join(dir, 'bad.json'), '{n:');
  await writeFile(join(dir, 'a.toml'), 'name = "x"\n[t]\nn = 1\n');
  await writeFile(join(dir, 'bad.toml'), 'name = \n');
});

describe('pathKind', () => {
  it('names a file, a folder and a missing path', async () => {
    expect([await pathKind(join(dir, 'a.txt')), await pathKind(join(dir, 'sub')), await pathKind(join(dir, 'none'))]).toEqual(['file', 'dir', 'missing']);
  });

  it('reports missing for a path under a file', async () => {
    expect(await pathKind(join(dir, 'a.txt', 'child'))).toBe('missing');
    expect(pathKindSync(join(dir, 'a.txt', 'child'))).toBe('missing');
  });
});

describe('readTextOrNull', () => {
  it('returns the text or null for a missing file', async () => {
    expect(await readTextOrNull(join(dir, 'a.txt'))).toBe('hello');
    expect(await readTextOrNull(join(dir, 'none.txt'))).toBeNull();
    expect(readTextOrNullSync(join(dir, 'a.txt', 'child'))).toBeNull();
  });

  it('throws kernel.fs.read for a folder', async () => {
    await expect(readTextOrNull(join(dir, 'sub'))).rejects.toMatchObject({ code: 'kernel.fs.read', context: { path: join(dir, 'sub') } });
  });
});

describe('readJsonOrNull', () => {
  it('parses JSON and gives null for a missing file', async () => {
    expect(await readJsonOrNull(join(dir, 'a.json'))).toEqual({ n: 1 });
    expect(await readJsonOrNull(join(dir, 'none.json'))).toBeNull();
  });

  it('throws kernel.fs.json for text that is not JSON', async () => {
    await expect(readJsonOrNull(join(dir, 'bad.json'))).rejects.toMatchObject({ code: 'kernel.fs.json' });
  });
});

describe('readTomlOrNull', () => {
  it('parses TOML and gives null for a missing file', async () => {
    expect(await readTomlOrNull(join(dir, 'a.toml'))).toEqual({ name: 'x', t: { n: 1 } });
    expect(await readTomlOrNull(join(dir, 'none.toml'))).toBeNull();
  });

  it('throws kernel.fs.toml for text that is not TOML', async () => {
    await expect(readTomlOrNull(join(dir, 'bad.toml'))).rejects.toMatchObject({ code: 'kernel.fs.toml' });
  });
});

describe('sha256', () => {
  it('gives the same hex for text and its bytes', () => {
    const expected = createHash('sha256').update('hello').digest('hex');
    expect([sha256('hello'), sha256(new TextEncoder().encode('hello'))]).toEqual([expected, expected]);
  });
});

describe('hashFile', () => {
  it('gives the sha256 hex of the file content', async () => {
    expect(await hashFile(join(dir, 'a.txt'))).toBe(sha256('hello'));
  });

  it('throws kernel.fs.read for a missing file', async () => {
    await expect(hashFile(join(dir, 'none.txt'))).rejects.toMatchObject({ code: 'kernel.fs.read' });
  });
});

describe('looksSecret', () => {
  it.each([
    'a/.env',
    'a/.env.production',
    'certs/server.pem',
    'certs/server.key',
    'certs/client.p12',
    'certs/client.pfx',
    'home/.ssh/id_rsa',
    'home/.ssh/id_ed25519',
    'home/.netrc',
    'home/.git-credentials',
    'gcloud/credentials.json',
    'a/token.secret',
  ])('takes %s for a secret file', (path) => {
    expect(looksSecret(path)).toBe(true);
  });

  it.each(['a/.env.example', 'a/.env.ci.example', 'home/.ssh/id_rsa.pub', 'a/notes.md', 'a/keys.json', 'a/environment.txt'])(
    'takes %s for a plain file',
    (path) => {
      expect(looksSecret(path)).toBe(false);
    },
  );
});

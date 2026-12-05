import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { FileSecretsDriver } from '../../../../src/index.mts';
import { OVERRIDE_FILE, STORE_FILE } from '../../../support/paths.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FileSecretsDriver', () => {
  it('merges several files; a later file wins', async () => {
    const d = new FileSecretsDriver({ path: [STORE_FILE, OVERRIDE_FILE] });
    expect(await d.get('DB_USER')).toBe('override_user');
    expect(await d.get('DB_PASSWORD')).toBe('fixture-password-1');
    expect(await d.list('E')).toEqual(['EXTRA_KEY']);
  });

  it('has no set method, since it does not support write', () => {
    const d = new FileSecretsDriver({ path: STORE_FILE });
    expect(d.supports('write')).toBe(false);
    expect('set' in d).toBe(false);
  });

  it('fails at construction for a missing file and names the key path', () => {
    expect(() => new FileSecretsDriver({ path: '/no/such/file.env' })).toThrow(
      expect.objectContaining({ code: 'secrets.file.missing', context: expect.objectContaining({ key: 'path' }) }),
    );
  });

  it('reads the file again on each call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-secrets-'));
    const file = join(dir, 'app.env');
    await writeFile(file, 'KEY_A=one\n');
    const d = new FileSecretsDriver({ path: file });
    expect(await d.get('KEY_A')).toBe('one');
    await writeFile(file, 'KEY_A=two\n');
    expect(await d.get('KEY_A')).toBe('two');
  });

  it('never writes a value to stdout, stderr or the console, also on a parse error', async () => {
    const out: string[] = [];
    const capture = (chunk: unknown): boolean => {
      out.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a) => void out.push(a.join(' ')));

    const dir = await mkdtemp(join(tmpdir(), 'lw-secrets-'));
    const bad = join(dir, 'bad.env');
    await writeFile(bad, 'GOOD=fine\nbroken line with fixture-password-1\n');

    const d = new FileSecretsDriver({ path: STORE_FILE });
    await d.get('DB_PASSWORD');
    await d.list('');
    const broken = new FileSecretsDriver({ path: bad });
    const error = await broken.get('GOOD').catch((err: unknown) => err);

    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as Error).message).not.toContain('fixture-password-1');
    expect(out).toEqual([]);
  });
});

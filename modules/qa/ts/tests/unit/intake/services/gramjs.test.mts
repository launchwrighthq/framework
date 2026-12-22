import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { preferGramJs } from '../../../../src/intake/services/gramjs.mts';

interface Probe {
  main(): Promise<{ TelegramClient: unknown }>;
  sessions(): Promise<{ StringSession: new (session: string) => { save(): string } }>;
}

let undo = (): void => undefined;
afterEach(() => undo());

/** A `node_modules` folder. Node itself loads the files in it, so the hook sees their imports. */
async function packagesDir(): Promise<string> {
  return join(await tmpDir(), 'node_modules');
}

/** A module in `dir` that imports GramJS as the QA library does. */
async function probeIn(dir: string): Promise<Probe> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'probe.mjs');
  await writeFile(file, "export const main = () => import('telegram');\nexport const sessions = () => import('telegram/sessions');\n");
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as Probe;
}

describe('preferGramJs', () => {
  it('gives the library @launchwrighthq/gramjs for telegram and telegram/sessions', async () => {
    const library = join(await packagesDir(), 'library');
    undo = preferGramJs(library);
    const probe = await probeIn(library);
    const vendored = (await import('@launchwrighthq/gramjs')) as { TelegramClient: unknown };
    expect((await probe.main()).TelegramClient).toBe(vendored.TelegramClient);
    expect(new (await probe.sessions()).StringSession('').save()).toBe('');
  });

  it('leaves the imports of a file outside the library alone', async () => {
    const packages = await packagesDir();
    undo = preferGramJs(join(packages, 'library'));
    const probe = await probeIn(join(packages, 'other'));
    await expect(probe.main()).rejects.toMatchObject({ code: 'ERR_MODULE_NOT_FOUND' });
  });
});

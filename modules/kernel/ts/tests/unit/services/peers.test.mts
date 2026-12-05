import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { optionalPeer } from '../../../src/index.mts';

const MISSING = '@launchwrighthq/no-such-peer';

/** A peer file that imports a package which is not installed. */
async function brokenPeer(): Promise<string> {
  const file = join(await tmpDir(), 'peer.mjs');
  await writeFile(file, "import 'lw-no-such-dependency-of-the-peer';\nexport const ok = true;\n");
  return pathToFileURL(file).href;
}

describe('optionalPeer', () => {
  it('returns the module that the load function gives', async () => {
    const mod = { ok: true };
    expect(await optionalPeer('@launchwrighthq/peer', async () => mod)).toBe(mod);
  });

  it('returns undefined when the peer package is not installed', async () => {
    expect(await optionalPeer(MISSING)).toBeUndefined();
    expect(await optionalPeer(`${MISSING}/sub`)).toBeUndefined();
  });

  it('returns undefined when the load function misses the peer itself', async () => {
    expect(await optionalPeer(MISSING, () => import(/* @vite-ignore */ MISSING))).toBeUndefined();
  });

  it('throws kernel.peer.load when a module inside the peer is missing', async () => {
    const url = await brokenPeer();
    await expect(optionalPeer('@launchwrighthq/peer', () => import(/* @vite-ignore */ url))).rejects.toMatchObject({
      code: 'kernel.peer.load',
      context: { name: '@launchwrighthq/peer' },
    });
  });

  it('throws kernel.peer.load with the cause for any other failure', async () => {
    const cause = new TypeError('peer boot failed');
    await expect(optionalPeer('@launchwrighthq/peer', () => Promise.reject(cause))).rejects.toMatchObject({ code: 'kernel.peer.load', cause });
  });
});

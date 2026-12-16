import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import adapter from '../../../../src/example/index.mts';

async function put(root: string, file: string, text = ''): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

describe('clientExampleAdapter', () => {
  it('is the default export of kind client', () => {
    expect(adapter.kind).toBe('client');
  });

  it('gives the recorder the app pages and the UI elements page', async () => {
    const root = await tmpDir();
    for (const page of ['home', 'profile', 'auth/two-factor']) await put(root, `apps/client/src/pages/${page}.page.tsx`);
    const entry = { name: 'client', app: 'apps/client', kit: 'solid' as const, base: '/', apiPattern: '^/v1/' };
    expect(await adapter.routes({ root, entry })).toEqual(['/', '/profile', '/ui-elements']);
  });
});

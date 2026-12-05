import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ENV_REGISTRY, envProvider } from '../../src/index.mts';

describe('envProvider', () => {
  it('binds the merged registry at boot', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-env-'));
    const file = join(dir, 'env.toml');
    await writeFile(file, '[keys.APP_URL]\ntype = "url"\nsecret = false\nblock = "App"\nsummary = "Public URL"\n');
    const app = createApp({ providers: [envProvider], config: { env: { files: [file] } } });
    await app.boot();
    expect(app.get(ENV_REGISTRY).keys.map((k) => k.name)).toEqual(['APP_URL']);
  });

  it('fails boot with BootError when a file is invalid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-env-'));
    const file = join(dir, 'env.toml');
    await writeFile(file, '[keys.BAD]\ntype = "nope"\n');
    const app = createApp({ providers: [envProvider], config: { env: { files: [file] } } });
    await expect(app.boot()).rejects.toThrow(/env/);
  });
});

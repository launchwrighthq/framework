// The qa module in the playground: boot refuses `qa.routes` in production,
// and the production client builds hold no `lw-qa-dev-only` marker, so
// `lw qa check --build` passes the playground. The dev server plugin of `/__states` is
// in the real client config, and `lw build client` never runs it.
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { LaunchwrightError, ssrOutDirs } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlaygroundApp, playgroundSections } from '../../src/main.mts';
import { qaCommand } from '@launchwrighthq/qa-adapter';
import { buildClient, type ClientBuild } from '../../../../tests/support/client-build.mts';
import { configWith, PLAYGROUND } from '../../../../tests/support/playground.mts';

let build: ClientBuild;
beforeAll(async () => {
  build = await buildClient();
});
afterAll(async () => build?.remove());

describe('qa routes in production', () => {
  it('boot fails with qa.routes.production when qa.routes is on in production', async () => {
    const config = configWith((c) => {
      c.modules['qa'] = { ...c.modules['qa'], routes: true };
      // No client build: the boot reaches the qa check instead of client.ssr.bundle_missing.
      c.modules['client'] = { ...c.modules['client'], ssr: { missingBundle: 'skip' } };
    });
    const app = await createPlaygroundApp({ env: 'production', config });
    const failure = await app.boot().then(
      () => null,
      (err: unknown) => err,
    );
    await app.shutdown();
    expect(failure).toBeInstanceOf(LaunchwrightError);
    expect((failure as LaunchwrightError).code).toBe('qa.routes.production');
  });
});

describe('the production client build', () => {
  it('holds no lw-qa-dev-only marker, and lw qa check --build passes the playground', async () => {
    const dirs = ssrOutDirs('client');
    const out = [dirs.client, dirs.miniClient].map((d) => join(build.root, d));
    for (const dir of out) expect({ dir, files: (await readdir(dir, { recursive: true })).length > 2 }).toEqual({ dir, files: true });

    const sections = playgroundSections();
    const qa = { ...(sections['qa'] as Record<string, unknown>), buildDirs: out.map((d) => relative(PLAYGROUND, d)) };
    const lines: string[] = [];
    const code = await qaCommand.run(['check', '--build'], { cwd: PLAYGROUND, env: 'local', config: { ...sections, qa }, out: (l) => void lines.push(l), err: (l) => void lines.push(l) });
    expect(lines).toEqual(['lw qa check: no finding']);
    expect(code).toBe(0);
  });
});

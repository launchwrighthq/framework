// Real Vite builds: the precache stamping of the service worker, and client bundles that leave
// the server renderers out.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILD_MARKER, PRECACHE_MARKER, precacheServiceWorker, serviceWorkerSource, stampServiceWorker } from '../../../src/index.mts';
import { solidBrowser } from '../../vitest.plugins.mts';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../../fixtures');
let out: string;

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'lw-client-build-'));
});
afterAll(async () => rm(out, { recursive: true, force: true }));

describe('the service worker', () => {
  it('is valid JavaScript with both markers', () => {
    const source = serviceWorkerSource({ networkOnly: ['/api/'] });
    expect(source).toContain(PRECACHE_MARKER);
    expect(source).toContain(BUILD_MARKER);
    expect(() => new Script(stampServiceWorker(source, { precache: ['/'], build: 'abc' }))).not.toThrow();
  });

  it('refuses a source without a marker', () => {
    expect(() => stampServiceWorker('const x = self.__LW_BUILD__;', { precache: [], build: 'x' })).toThrow(expect.objectContaining({ code: 'client.sw.marker' }));
  });

  it('stamps the hashed assets of a real build and a build id into sw.js', async () => {
    const dist = join(out, 'sw');
    const run = async () =>
      build({
        root: join(fixtures, 'sw-app'),
        configFile: false,
        logLevel: 'silent',
        plugins: [precacheServiceWorker()],
        build: { outDir: dist, emptyOutDir: true },
      });
    await run();
    const sw = await readFile(join(dist, 'sw.js'), 'utf8');
    expect(sw).not.toContain(PRECACHE_MARKER);
    const precache = JSON.parse(/const PRECACHE = (\[.*?\]);/.exec(sw)?.[1] ?? '[]') as string[];
    expect(precache[0]).toBe('/');
    expect(precache.some((p) => /^\/assets\/index-[\w-]+\.js$/.test(p))).toBe(true);
    expect(precache.some((p) => /^\/assets\/lazy-[\w-]+\.js$/.test(p))).toBe(true);
    expect(precache.some((p) => /^\/assets\/index-[\w-]+\.css$/.test(p))).toBe(true);
    expect(precache).not.toContain('/sw.js');
    const id = /const BUILD = "([0-9a-f]{12})";/.exec(sw)?.[1];
    expect(id).toBeDefined();
    // The same build gives the same id.
    await run();
    expect(await readFile(join(dist, 'sw.js'), 'utf8')).toContain(`const BUILD = "${id}";`);
  });
});

// vite-plugin-solid narrows the JSX transform to its own files, so a React entry builds without it.
async function bundle(entry: string, kit: 'solid' | 'react'): Promise<string> {
  const result = (await build({
    root: fixtures,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    ...(kit === 'solid' ? { plugins: [solidBrowser()] } : { oxc: { jsx: { runtime: 'automatic', importSource: 'react' } } }),
    build: { write: false, minify: false, rolldownOptions: { input: join(fixtures, 'bundle', entry) } },
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((o) => o.output)
    .map((chunk) => (chunk.type === 'chunk' ? chunk.code : ''))
    .join('\n');
}

describe('client bundles', () => {
  it('a React client entry has no server renderer', async () => {
    const code = await bundle('react-entry.mts', 'react');
    expect(code).toContain('hydrateRoot');
    expect(code).not.toContain('renderToPipeableStream');
    expect(code).not.toContain('React could not render the shell');
  });

  it('a Solid client entry has no server renderer', async () => {
    const code = await bundle('solid-entry.mts', 'solid');
    expect(code).toContain('Hydration Mismatch');
    expect(code).not.toContain('function renderToStream');
    expect(code).not.toContain('The Solid stream failed');
  });
});

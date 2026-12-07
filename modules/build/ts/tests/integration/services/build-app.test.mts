import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plugin } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import { budgetPages, type BuildReport, buildWebApp, type BuildWebAppOptions } from '../../../src/index.mts';
import { copyFixture, FIXTURES, fixtureConfig, inProduction, listFiles, outDir, text } from '../../support/build.mts';

const SSR_ON = { enabled: true, stream: true };
const SSR_OFF = { enabled: false, stream: true };
const PRESETS = pathToFileURL(join(import.meta.dirname, '..', '..', '..', 'src', 'services', 'presets.mts')).href;
const MOUNT = '/tg/';

interface Rendered {
  library: string;
  pages: string[];
  html: string;
}

/** Loads a built server entry in a plain Node process, as the serving node app does, and renders one page. */
function renderWithNode(file: string, page: string): Rendered {
  const code = [
    `const m = await import(${JSON.stringify(pathToFileURL(file).href)});`,
    `const html = await m.createRenderer({}).render(${JSON.stringify(page)});`,
    'process.stdout.write(JSON.stringify({ library: m.library, pages: Object.keys(m.pages), html }));',
  ].join('\n');
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' })) as Rendered;
}

function fakeShell(): Plugin {
  return { name: 'fake-telegram-shell', transformIndexHtml: () => [{ tag: 'script', children: 'window.__lwShell=1', injectTo: 'head-prepend' }] };
}

async function build(root: string, app: BuildWebAppOptions['app'], more: Partial<BuildWebAppOptions> = {}): Promise<BuildReport> {
  return inProduction(() => buildWebApp({ root, app, config: fixtureConfig({ scopes: [app.path], bundle: true }), ...more }));
}

/**
 * Writes the `vite.config.mts` of app folder `app`: `webPreset` with `options`, as an app's own
 * config calls it. Gives the build options that load it: the Vite module runner compiles the
 * TypeScript of the presets, as the `tsx` loader of the CLI does.
 */
async function ownConfig(app: string, options: string): Promise<Partial<BuildWebAppOptions>> {
  await writeFile(join(app, 'vite.config.mts'), `import { webPreset } from ${JSON.stringify(PRESETS)};\nexport default webPreset(${options});\n`);
  return { config: { ...fixtureConfig({ scopes: [app], bundle: true }), configLoader: 'runner' } };
}

/** Text of `bytes` hex digits from a fixed linear congruential sequence: brotli cannot shrink it much. */
function noise(bytes: number): string {
  let x = 1;
  let out = '';
  while (out.length < bytes) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out += x.toString(16);
  }
  return out.slice(0, bytes);
}

describe('buildWebApp', () => {
  describe('a Solid app with a heavy page', () => {
    let root: string;
    let app: string;
    let report: BuildReport;
    beforeAll(async () => {
      root = await outDir();
      app = await copyFixture('ssr-solid');
      await writeFile(join(app, 'src/pages/heavy.page.tsx'), `export const DATA = ${JSON.stringify(noise(60_000))};\nexport default function Heavy() {\n  return <p>{DATA.length}</p>;\n}\n`);
      report = await build(root, { name: 'web', path: app, ssr: SSR_ON });
    });

    it('writes the client document with the three markers and the app head', async () => {
      const html = await text(join(root, 'dist/web/client/index.html'));
      for (const marker of ['<!--ssr-head-->', '<!--ssr-body-->', '<!--ssr-scripts-->']) expect(html).toContain(marker);
      expect(html).toContain('name="lw-fixture"');
      expect(html).toMatch(/<script type="module" crossorigin src="\/assets\/[\w-]+\.js"><\/script>/);
      expect(await listFiles(join(root, 'dist/web/client'))).toEqual(expect.arrayContaining(['.vite/manifest.json', '.vite/ssr-manifest.json', 'index.html']));
    });

    it('writes a server entry that a plain Node process renders', () => {
      const rendered = renderWithNode(join(root, 'dist/web/server/entry-server.mjs'), 'home');
      expect(rendered.library).toBe('solid');
      expect(rendered.pages).toEqual(['about', 'auth/sign-in', 'heavy', 'home']);
      expect(rendered.html).toMatch(/<main[^>]*><h1[^>]*>solid home<\/h1><\/main>/);
    });

    it('reports the output folders of the web target', () => {
      expect(report.outputs.map((o) => ({ target: o.target, client: o.client, server: o.server }))).toEqual([
        { target: 'web', client: join(root, 'dist/web/client'), server: join(root, 'dist/web/server') },
      ]);
    });

    it('measures each page document with its stylesheets and preloads', () => {
      const pages = report.outputs[0]!.pages;
      expect(pages.map((p) => p.page)).toEqual(['about', 'auth/sign-in', 'heavy', 'home']);
      const home = pages.find((p) => p.page === 'home')!;
      expect(home.file).toBe('src/pages/home.page.tsx');
      expect(home.measure.stylesheets).toEqual([expect.stringMatching(/^\/assets\/[\w-]+\.css$/)]);
      expect(home.measure.preloads.length).toBeGreaterThan(0);
      expect(report.overBudget).toEqual([]);
    });

    it('fails only the page above the script cap', async () => {
      const pages = report.outputs[0]!.pages;
      const light = Math.max(...pages.filter((p) => p.page !== 'heavy').map((p) => p.measure.scriptBytes));
      const heavy = pages.find((p) => p.page === 'heavy')!.measure.scriptBytes;
      expect(heavy).toBeGreaterThan(light);
      const cap = (light + heavy) / 2 / 1024;
      const capped = await budgetPages({ dir: join(root, 'dist/web/client'), base: '/', pageFiles: Object.fromEntries(pages.map((p) => [p.page, p.file])), budget: { scriptKbBrotli: cap } });
      expect(capped.filter((p) => p.breaches.length > 0).map((p) => p.page)).toEqual(['heavy']);
      expect(capped.find((p) => p.page === 'heavy')!.breaches).toEqual([expect.stringContaining(`of brotli script, budget ${cap} KiB`)]);
    });
  });

  it('lists each page over a small cap in the report', async () => {
    const root = await outDir();
    const report = await build(root, { name: 'web', path: join(FIXTURES, 'ssr-solid'), ssr: SSR_ON }, { budget: { scriptKbBrotli: 1 } });
    expect(report.overBudget.map((p) => `${p.target} ${p.page}`)).toEqual(['web about', 'web auth/sign-in', 'web home']);
  });

  it('builds the Mini App under its mount with the Telegram shell first in the head', async () => {
    const root = await outDir();
    const report = await build(root, { name: 'web', path: join(FIXTURES, 'ssr-solid'), ssr: SSR_ON, miniApp: { mount: MOUNT, ssr: SSR_ON } }, { miniShell: async () => fakeShell() });
    expect(report.outputs.map((o) => o.target)).toEqual(['web', 'mini']);
    const html = await text(join(root, 'dist/web/mini/client/index.html'));
    expect(html).toMatch(/<head><script>window\.__lwShell=1;?<\/script>/);
    expect(html).toMatch(/<script type="module" crossorigin src="\/tg\/assets\/[\w-]+\.js"><\/script>/);
    expect(await text(join(root, 'dist/web/client/index.html'))).not.toContain('__lwShell');
    expect(renderWithNode(join(root, 'dist/web/mini/server/entry-server.mjs'), 'about').html).toContain('solid about');
  });

  it('copies Partytown to the client folder of each worker target only, outside the page budget', async () => {
    const root = await outDir();
    const app = { name: 'web', path: join(FIXTURES, 'ssr-solid'), ssr: SSR_ON, miniApp: { mount: MOUNT, ssr: SSR_ON } };
    const plain = await build(await outDir(), app, { miniShell: async () => fakeShell() });
    const report = await build(root, app, { miniShell: async () => fakeShell(), partytown: ['web'] });
    expect((await listFiles(join(root, 'dist/web/client'))).filter((f) => f.startsWith('~partytown/'))).toContain('~partytown/partytown.js');
    expect((await listFiles(join(root, 'dist/web/mini/client'))).filter((f) => f.startsWith('~partytown/'))).toEqual([]);
    const bytes = (r: BuildReport): number[] => r.outputs.flatMap((o) => o.pages.map((p) => p.measure.scriptBytes));
    expect(bytes(report)).toEqual(bytes(plain));
  });

  it('builds a React app with no index.html from the framework template', async () => {
    const root = await outDir();
    await build(root, { name: 'shop', path: join(FIXTURES, 'ssr-react'), ssr: SSR_ON });
    const html = await text(join(root, 'dist/shop/client/index.html'));
    for (const marker of ['<!--ssr-head-->', '<!--ssr-body-->', '<!--ssr-scripts-->']) expect(html).toContain(marker);
    const rendered = renderWithNode(join(root, 'dist/shop/server/entry-server.mjs'), 'home');
    expect(rendered.library).toBe('react');
    expect(rendered.html).toBe('<h1>react home</h1>');
  });
  describe('an app with SSR off', () => {
    it('builds both bundles when its own config uses the generated entries', async () => {
      const root = await outDir();
      const app = await copyFixture('ssr-solid');
      const own = await ownConfig(app, "{ ui: 'solid' }");
      const report = await build(root, { name: 'web', path: app, ssr: SSR_OFF }, own);
      expect(report.outputs.map((o) => ({ target: o.target, client: o.client, server: o.server }))).toEqual([
        { target: 'web', client: join(root, 'dist/web/client'), server: join(root, 'dist/web/server') },
      ]);
      expect(renderWithNode(join(root, 'dist/web/server/entry-server.mjs'), 'home').html).toContain('solid home');
    });

    it('writes a client-only build of own entries to the folder that it reports', async () => {
      const root = await outDir();
      const app = await copyFixture('solid');
      const own = await ownConfig(app, "{ ui: 'solid', ssr: { entry: 'src/entry-server.tsx' } }");
      const report = await build(root, { name: 'web', path: app, ssr: SSR_OFF }, own);
      expect(report.outputs.map((o) => ({ target: o.target, client: o.client, server: o.server }))).toEqual([{ target: 'web', client: join(root, 'dist/web/client'), server: null }]);
      expect(await listFiles(join(root, 'dist/web/client'))).toContain('index.html');
    });

    it('refuses a config that moves the client folder of a client-only build', async () => {
      const root = await outDir();
      const elsewhere = join(root, 'elsewhere');
      const built = build(root, { name: 'web', path: join(FIXTURES, 'solid'), ssr: SSR_OFF }, { config: { ...fixtureConfig({ scopes: [] }), environments: { client: { build: { outDir: elsewhere } } } } });
      await expect(built).rejects.toThrow(LaunchwrightError);
      await expect(built).rejects.toMatchObject({ code: 'build.app.out_dir', context: { outDir: elsewhere, expected: join(root, 'dist/web/client') } });
    });

    it('builds both bundles of an app with no Vite config and no own module script', async () => {
      const root = await outDir();
      const report = await build(root, { name: 'web', path: join(FIXTURES, 'ssr-solid'), ssr: SSR_OFF });
      expect(report.outputs.map((o) => ({ target: o.target, client: o.client, server: o.server }))).toEqual([
        { target: 'web', client: join(root, 'dist/web/client'), server: join(root, 'dist/web/server') },
      ]);
      expect(renderWithNode(join(root, 'dist/web/server/entry-server.mjs'), 'about').html).toContain('solid about');
    });

    it('refuses an app with no own module script whose config does not use the generated entries', async () => {
      const root = await outDir();
      const app = await copyFixture('ssr-solid');
      const built = build(root, { name: 'web', path: app, ssr: SSR_OFF }, await ownConfig(app, "{ ui: 'solid', ssr: false }"));
      await expect(built).rejects.toMatchObject({ code: 'build.app.entries', context: { dir: app, target: 'web' } });
    });
  });
});

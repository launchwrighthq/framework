import { execFileSync } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { optimizeDeps, resolveConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { BROWSER_FLOOR, consolePreset, miniAppPreset, ssrPreset, webPreset } from '../../../src/index.mts';
import { FIXTURES, listFiles, outDir, rejection, text, viteBuild } from '../../support/build.mts';

/** Calls `render()` of a built server bundle in a plain Node process, as a production server does. */
function renderWithNode(file: string): string {
  const code = `const m = await import(${JSON.stringify(pathToFileURL(file).href)}); process.stdout.write(m.render());`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
}

async function clientScript(dir: string): Promise<string> {
  const file = (await readdir(join(dir, 'assets'))).find((f) => f.endsWith('.js'));
  if (!file) throw new Error(`no script in ${dir}/assets`);
  return text(join(dir, 'assets', file));
}

describe('webPreset', () => {
  it('builds a hydratable Solid client and a Solid SSR server in one build', async () => {
    const dir = await outDir();
    const config = webPreset({ ui: 'solid', outDir: dir, ssr: { entry: 'src/entry-server.tsx' }, overrides: { ssr: { noExternal: true } } });
    await viteBuild('solid', config, { app: true });
    const files = await listFiles(dir);
    expect(files).toEqual(expect.arrayContaining(['client/.vite/ssr-manifest.json', 'client/index.html', 'server/entry-server.mjs']));
    expect(files.filter((f) => f.startsWith('server/') && f.endsWith('.html'))).toEqual([]);
    const html = await text(join(dir, 'client/index.html'));
    expect(html).toContain('<div id="app"><!--ssr-outlet--></div>');
    expect(html).not.toContain('\n  ');
    // Hydratable output looks DOM nodes up by hydration key (Solid `getNextElement`); plain SPA output does not.
    expect(await clientScript(join(dir, 'client'))).toMatch(/\.completed\.add\(/);
    expect(renderWithNode(join(dir, 'server/entry-server.mjs'))).toMatch(/<button data-hk=[^>]*>solid count <!--\$-->0<!--\/-->\s*<\/button>/);
  });

  it('builds a React client and a React SSR server in one build', async () => {
    const dir = await outDir();
    const config = webPreset({ ui: 'react', outDir: dir, ssr: { entry: 'src/entry-server.tsx' }, overrides: { ssr: { noExternal: true } } });
    await viteBuild('react', config, { app: true });
    const files = await listFiles(dir);
    expect(files).toEqual(expect.arrayContaining(['client/.vite/ssr-manifest.json', 'client/index.html', 'server/entry-server.mjs']));
    expect(await clientScript(join(dir, 'client'))).toContain('hydrateRoot');
    expect(renderWithNode(join(dir, 'server/entry-server.mjs'))).toBe('<button>react count <!-- -->0</button>');
  });

  it('builds a client only without ssr, and the budget plugin is active', async () => {
    const dir = await outDir();
    await viteBuild('solid', webPreset({ outDir: dir, ssr: false }));
    expect(await listFiles(dir)).toEqual([expect.stringMatching(/^assets\/core-[\w-]+\.js$|^assets\/index-[\w-]+\.js$/), 'index.html']);
    const err = await rejection(viteBuild('solid', webPreset({ outDir: await outDir(), ssr: false, budget: { scriptKbBrotli: 1 } })));
    expect(err.message).toContain('index.html is over budget');
  });

  it('compiles lucide-solid for the server in a Solid preset', async () => {
    // lucide-solid ships JSX source under the solid condition; the server must load it through Vite.
    const resolved = await resolveConfig({ ...webPreset({ ui: 'solid', ssr: false }), root: join(FIXTURES, 'solid'), configFile: false, logLevel: 'silent' }, 'serve');
    expect(resolved.ssr.noExternal).toEqual(expect.arrayContaining(['lucide-solid']));
  });

  it('merges overrides over the preset', () => {
    const config = webPreset({ ui: 'react', ssr: { entry: 'src/entry-server.tsx' }, overrides: { base: '/app/', environments: { ssr: { build: { target: 'node24' } } } } });
    expect(config.base).toBe('/app/');
    expect(config.environments?.ssr?.build?.target).toBe('node24');
    expect(config.environments?.client?.build?.ssrManifest).toBe(true);
  });
});

describe('miniAppPreset', () => {
  it('renders on the server under the default mount from the generated server entry', () => {
    const config = miniAppPreset();
    expect(config.base).toBe('/tg/');
    expect(config.environments?.ssr?.build?.rolldownOptions?.input).toEqual({ 'entry-server': 'virtual:lw-server-entry' });
    expect(config.environments?.client?.build?.manifest).toBe(true);
  });

  it('builds a Solid SPA shell with relative asset URLs', async () => {
    const dir = await outDir();
    await viteBuild('solid', miniAppPreset({ outDir: dir, ssr: false }));
    const html = await text(join(dir, 'index.html'));
    expect(html).toMatch(/<script type="module" crossorigin src="\.\/assets\/index-[\w-]+\.js"><\/script>/);
    expect(await clientScript(dir)).not.toMatch(/\.completed\.add\(/);
  });

  it('copies Partytown to the client output with the partytown option only', async () => {
    const [on, off] = [await outDir(), await outDir()];
    await viteBuild('solid', miniAppPreset({ outDir: on, ssr: false, partytown: true }));
    await viteBuild('solid', miniAppPreset({ outDir: off, ssr: false }));
    expect([(await listFiles(on)).includes('~partytown/partytown.js'), (await listFiles(off)).some((f) => f.startsWith('~partytown/'))]).toEqual([true, false]);
  });

  it('writes the bundle stamp of the build variables', async () => {
    const dir = await outDir();
    await viteBuild('stamp', miniAppPreset({ outDir: dir, ssr: false, vars: { LW_VERSION: '1.4.0', LW_RELEASE: '1842-a1b2c3d' }, budget: false }));
    expect(await clientScript(dir)).toContain('stamp 1.4.0 1842-a1b2c3d');
  });
});

describe('consolePreset', () => {
  it('builds a React SPA with the browser floor', async () => {
    const dir = await outDir();
    const config = consolePreset({ outDir: dir });
    expect(config.appType).toBe('spa');
    await viteBuild('react', config);
    expect(await listFiles(dir)).toEqual([expect.stringMatching(/^assets\/index-[\w-]+\.js$/), 'index.html']);
    expect(await clientScript(dir)).toContain('createRoot');
    expect(BROWSER_FLOOR).toHaveLength(4);
  });

  it('bundles for dev an installed package whose .tsx file is an entry and an import', async () => {
    const root = await outDir();
    const kit = join(root, 'node_modules/kit');
    await mkdir(kit, { recursive: true });
    await writeFile(join(root, 'package.json'), '{ "name": "app" }');
    await writeFile(join(kit, 'package.json'), JSON.stringify({ name: 'kit', type: 'module', exports: { '.': './index.mts', './chart': './chart.tsx' } }));
    await writeFile(join(kit, 'index.mts'), "export const load = () => import('./chart.tsx');\n");
    await writeFile(join(kit, 'chart.tsx'), 'export const chart: string = "chart";\n');
    const config = consolePreset({ overrides: { root, optimizeDeps: { include: ['kit', 'kit/chart'] } } });
    const { optimized } = await optimizeDeps(await resolveConfig({ ...config, configFile: false, logLevel: 'silent' }, 'serve'), true);
    expect(Object.keys(optimized)).toEqual(expect.arrayContaining(['kit', 'kit/chart']));
  });
});

describe('ssrPreset', () => {
  it('builds a server bundle only', async () => {
    const dir = await outDir();
    await viteBuild('react', ssrPreset({ entry: 'src/entry-server.tsx', ui: 'react', outDir: dir, overrides: { ssr: { noExternal: true } } }));
    expect(await listFiles(dir)).toEqual(['entry-server.js']);
    expect(renderWithNode(join(dir, 'entry-server.js'))).toBe('<button>react count <!-- -->0</button>');
  });
});

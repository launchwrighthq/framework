import { join } from 'node:path';
import { createServer, type InlineConfig, mergeConfig, type PluginOption, type ViteDevServer } from 'vite';
import solid from 'vite-plugin-solid';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLIENT_ENTRY_MODULE, clientEntries, type ClientEntriesOptions, miniAppTarget, PAGES_MODULE, ROUTES_MODULE, SERVER_ENTRY_MODULE } from '../../../src/index.mts';
import { FIXTURES, fixtureConfig } from '../../support/build.mts';

interface Start {
  pages: Record<string, unknown>;
  pageFiles?: Record<string, string>;
  root?: { default?: unknown };
  mini?: boolean;
}

const starts = (): Start[] => ((globalThis as { __lwStarts?: Start[] }).__lwStarts ??= []);
const servers: ViteDevServer[] = [];

/** A middleware Vite server of a fixture app with `plugins`, for the server side of the virtual modules. */
async function devServer(fixture: string, plugins: PluginOption[]): Promise<ViteDevServer> {
  const config: InlineConfig = {
    root: join(FIXTURES, fixture),
    configFile: false,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    plugins: [solid({ ssr: true }), ...plugins],
  };
  const server = await createServer(mergeConfig(config, fixtureConfig()));
  servers.push(server);
  return server;
}

async function startOf(fixture: string, opts: ClientEntriesOptions, more: PluginOption[] = []): Promise<Start> {
  const server = await devServer(fixture, [clientEntries(opts), ...more]);
  await server.ssrLoadModule(CLIENT_ENTRY_MODULE);
  const last = starts().at(-1);
  if (last === undefined) throw new Error('the client entry did not call startClient');
  return last;
}

beforeEach(() => {
  starts().length = 0;
  delete (globalThis as { __lwOwnEntry?: boolean }).__lwOwnEntry;
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe('clientEntries', () => {
  it('maps each page file to its name below the page folder', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'solid' })]);
    const mod = (await server.ssrLoadModule(PAGES_MODULE)) as { pages: Record<string, unknown>; pageFiles: Record<string, string> };
    expect(Object.keys(mod.pages)).toEqual(['about', 'auth/sign-in', 'home']);
    expect(mod.pageFiles).toEqual({ about: 'src/pages/about.page.tsx', 'auth/sign-in': 'src/pages/auth/sign-in.page.tsx', home: 'src/pages/home.page.tsx' });
  });

  it('loads a page module through its lazy import', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'solid' })]);
    const { pages } = (await server.ssrLoadModule(PAGES_MODULE)) as { pages: Record<string, () => Promise<{ default: unknown }>> };
    expect(typeof (await pages.home!()).default).toBe('function');
  });

  it('starts the Solid client with the pages, the page files and the root module', async () => {
    const start = await startOf('ssr-solid', { ui: 'solid' });
    expect(Object.keys(start.pages)).toEqual(['about', 'auth/sign-in', 'home']);
    expect(start.pageFiles?.home).toBe('src/pages/home.page.tsx');
    expect(typeof start.root?.default).toBe('function');
    expect(start.mini).toBe(false);
  });

  it('starts the React client with no root module when the app has no root file', async () => {
    const server = await devServer('ssr-react', [clientEntries({ ui: 'react' })]);
    const entry = (await server.ssrLoadModule(SERVER_ENTRY_MODULE)) as { library: string };
    await server.ssrLoadModule(CLIENT_ENTRY_MODULE);
    expect(entry.library).toBe('react');
    expect(starts()).toHaveLength(1);
    expect(Object.keys(starts()[0]!.pages)).toEqual(['home']);
    expect(starts()[0]!.root).toBeUndefined();
  });

  it('starts the Mini App client when the config marks the Mini App target', async () => {
    const start = await startOf('ssr-solid', { ui: 'solid' }, [miniAppTarget('/tg/')]);
    expect(start.mini).toBe(true);
  });

  it('builds the server renderer with the pages and the root module', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'solid' })]);
    const entry = (await server.ssrLoadModule(SERVER_ENTRY_MODULE)) as {
      library: string;
      pages: Record<string, unknown>;
      createRenderer(opts: unknown): { options: Record<string, unknown>; render(name: string): Promise<string> };
    };
    expect(entry.library).toBe('solid');
    const renderer = entry.createRenderer({ template: 'kept' });
    expect(renderer.options.template).toBe('kept');
    expect(await renderer.render('about')).toMatch(/^<main[^>]*><h2[^>]*>solid about<\/h2><\/main>$/);
  });

  it('uses the own client and server entries in place of the generated ones', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'solid', entry: 'src/own/entry.mts', serverEntry: 'src/own/server.mts' })]);
    await server.ssrLoadModule(CLIENT_ENTRY_MODULE);
    const entry = (await server.ssrLoadModule(SERVER_ENTRY_MODULE)) as { library: string };
    expect((globalThis as { __lwOwnEntry?: boolean }).__lwOwnEntry).toBe(true);
    expect(starts()).toEqual([]);
    expect(entry.library).toBe('own');
  });

  it('keeps the first plugin when a config holds two', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'react' }), clientEntries({ ui: 'solid' })]);
    const entry = (await server.ssrLoadModule(SERVER_ENTRY_MODULE)) as { library: string };
    expect(entry.library).toBe('react');
  });

  it('gives no page routes on the server', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'solid' })]);
    expect(((await server.ssrLoadModule(ROUTES_MODULE)) as { routes: unknown[] }).routes).toEqual([]);
  });

  it('puts the client entry script after the scripts marker of index.html', async () => {
    const server = await devServer('ssr-solid', [clientEntries({ ui: 'solid' })]);
    const html = await server.transformIndexHtml('/', '<html><head><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>');
    expect(html).toContain('<!--ssr-scripts--><script type="module" src="/@lw/client-entry"></script>');
  });
});

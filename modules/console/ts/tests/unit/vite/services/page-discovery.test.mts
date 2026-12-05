// The page discovery plugin: the file scan, the virtual module, the dev server reload, and a real
// `vite build` of a fixture app whose pages no file lists.
import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import type { Plugin, ViteDevServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { findPageFiles, PAGES_MODULE, pageDiscovery, pagesModuleCode } from '../../../../src/vite/index.mts';
import { FIXTURES, recorder, viteBuild } from '../../../support/vite-build.mts';

const RUNTIME = join(import.meta.dirname, '..', '..', '..', '..', 'src', 'react', 'services', 'page-discovery.mts');

async function appWith(files: string[]): Promise<string> {
  const root = await tmpDir();
  for (const file of files) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), '');
  }
  return root;
}

function hook<K extends 'resolveId' | 'load' | 'configResolved' | 'configureServer'>(plugin: Plugin, name: K): (...args: unknown[]) => unknown {
  return plugin[name] as (...args: unknown[]) => unknown;
}

describe('findPageFiles', () => {
  it('finds the page files in nested folders and skips other files and node_modules', async () => {
    const root = await appWith(['src/a.page.tsx', 'src/ops/b.page.tsx', 'src/c.tsx', 'src/node_modules/x/d.page.tsx']);
    expect(await findPageFiles(join(root, 'src'), '.page.tsx')).toEqual([join(root, 'src/a.page.tsx'), join(root, 'src/ops/b.page.tsx')]);
  });

  it('wraps a missing folder in a console.pages.dir error', async () => {
    const root = await tmpDir();
    await expect(findPageFiles(join(root, 'missing'), '.page.tsx')).rejects.toMatchObject({ code: 'console.pages.dir', cause: expect.objectContaining({ code: 'ENOENT' }) });
  });
});

describe('pagesModuleCode', () => {
  it('imports each file and passes the files with their app paths to discoveredPages', () => {
    const code = pagesModuleCode('/app', ['/app/src/a.page.tsx'], '@launchwrighthq/console/react');
    expect(code.split('\n')).toEqual([
      'import { discoveredPages } from "@launchwrighthq/console/react";',
      'import * as page0 from "/app/src/a.page.tsx";',
      'export const pageFiles = [',
      '  ["src/a.page.tsx", page0],',
      '];',
      'export const pages = discoveredPages(pageFiles);',
      '',
    ]);
  });
});

describe('pageDiscovery', () => {
  it('loads the virtual module from the page folder of the Vite root', async () => {
    const root = await appWith(['web/a.page.tsx']);
    const plugin = pageDiscovery({ dir: 'web', runtime: 'rt' });
    hook(plugin, 'configResolved')({ root });
    const id = hook(plugin, 'resolveId')(PAGES_MODULE) as string;
    expect(hook(plugin, 'resolveId')('other')).toBeNull();
    expect(await hook(plugin, 'load')(id)).toBe(pagesModuleCode(root, [join(root, 'web/a.page.tsx')], 'rt'));
  });

  it('invalidates the module and reloads the page when a page file is added or removed', () => {
    const watcher = new EventEmitter();
    const invalidated: unknown[] = [];
    const sent: unknown[] = [];
    const mod = { id: 'pages' };
    const server = {
      watcher,
      moduleGraph: { getModuleById: () => mod, invalidateModule: (m: unknown) => invalidated.push(m) },
      ws: { send: (payload: unknown) => sent.push(payload) },
    } as unknown as ViteDevServer;
    hook(pageDiscovery(), 'configureServer')(server);
    watcher.emit('add', '/app/src/x.page.tsx');
    watcher.emit('change', '/app/src/x.page.tsx');
    watcher.emit('unlink', '/app/src/x.tsx');
    watcher.emit('unlink', '/app/src/x.page.tsx');
    expect(invalidated).toEqual([mod, mod]);
    expect(sent).toEqual([{ type: 'full-reload' }, { type: 'full-reload' }]);
  });

  it('builds an app whose page files reach the bundle with no list of them', async () => {
    const ids: string[] = [];
    await viteBuild('discovery-app', { plugins: [pageDiscovery({ runtime: RUNTIME }), recorder(ids)] });
    const app = join(FIXTURES, 'discovery-app');
    expect(ids.filter((id) => id.startsWith(`${app}/src/`)).sort()).toEqual([`${app}/src/pages/notes.page.tsx`, `${app}/src/pages/ops/queue.page.tsx`]);
  });
});

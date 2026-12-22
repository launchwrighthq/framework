// The page discovery plugin: the file scan, the virtual module, the dev server reload, and a real
// `vite build` of a fixture app whose pages no file lists.
import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import type { Plugin, ViteDevServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { findPageFiles, PAGES_MODULE, pageDiscovery, pagesModuleCode } from '../../../../src/vite/index.mts';
import { type ChunkFiles, chunkRecorder, FIXTURES, viteBuild } from '../../../support/vite-build.mts';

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
  it('reads the facts of each file and imports the file by route', () => {
    const code = pagesModuleCode('/app', ['/app/src/a.page.tsx'], '@launchwrighthq/console/react');
    expect(code.split('\n')).toEqual([
      'import { discoveredPages, lazyPage } from "@launchwrighthq/console/react";',
      'import { meta as meta0 } from "/app/src/a.page.tsx?lw-facts";',
      'export const pageFiles = [',
      '  ["src/a.page.tsx", lazyPage(meta0, () => import("/app/src/a.page.tsx"))],',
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

  it('builds an app whose page files each get a chunk of their own', async () => {
    const chunks: ChunkFiles[] = [];
    await viteBuild('discovery-app', { plugins: [pageDiscovery({ runtime: RUNTIME }), chunkRecorder(chunks)] });
    const pages = join(FIXTURES, 'discovery-app', 'src', 'pages');
    for (const file of [join(pages, 'notes.page.tsx'), join(pages, 'ops', 'queue.page.tsx')]) {
      expect(chunks.filter((c) => c.ids.includes(file)).map((c) => c.first)).toEqual([false]);
      expect(chunks.filter((c) => c.ids.includes(`${file}?lw-facts`)).map((c) => c.first)).toEqual([true]);
    }
  });

  it('leaves the pages of a module that is not enabled out of a build', async () => {
    const chunks: ChunkFiles[] = [];
    await viteBuild('console-app', { plugins: [pageDiscovery({ runtime: RUNTIME, modules: ['auth', 'rbac'] }), chunkRecorder(chunks)] });
    const pages = chunks.flatMap((c) => c.ids).filter((id) => id.includes('/src/console/shared/') && id.endsWith('.page.tsx'));
    expect(pages.map((id) => basename(id)).sort()).toEqual(['admins.page.tsx', 'dashboard.page.tsx', 'roles.page.tsx', 'sessions.page.tsx', 'user.page.tsx', 'users.page.tsx']);
    expect(chunks.filter((c) => c.first).flatMap((c) => c.ids).filter((id) => id.endsWith('.page.tsx'))).toEqual([]);
  });

  it('keeps every page in a build with modules false', async () => {
    const chunks: ChunkFiles[] = [];
    await viteBuild('console-app', { plugins: [pageDiscovery({ runtime: RUNTIME, modules: false }), chunkRecorder(chunks)] });
    expect(chunks.some((c) => c.ids.some((id) => id.endsWith('/shared/webhooks.page.tsx')))).toBe(true);
  });
});

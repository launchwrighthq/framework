// Each sidebar entry of a console draws its own icon. The guard loads every page file of every
// module as page discovery does, builds the sidebar of each console kind with every leaf, module
// and feature, and compares the lucide icons of the top entries. The UI elements pages join the
// operator console, as in the demo build.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stories } from '@launchwrighthq/ui/react/stories';
import { describe, expect, it } from 'vitest';
import { buildRouteTable, lucideName, type PageEntry, pageModuleOf } from '../../src/react/index.mts';
import { uiElementPages } from '../../src/react/services/ui-elements.tsx';

const MODULES = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * The icons that two entries of one console share today, as `<kind>:<lucide name>`. The pages get
 * their top entries and icons in their own change; this list only shrinks.
 */
const SHARED_TODAY: readonly string[] = [
  'operator:activity',
  'operator:bell',
  'operator:bot',
  'operator:credit-card',
  'operator:globe',
  'operator:key',
  'operator:link',
  'operator:list',
  'partner:activity',
  'partner:credit-card',
  'partner:users',
];

function pageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules' || e.name === 'stubs' || e.name === 'fixtures') return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? pageFiles(path) : e.name.endsWith('.page.tsx') ? [path] : [];
  });
}

async function modulePages(): Promise<PageEntry[]> {
  const files = readdirSync(MODULES, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => {
      const src = join(MODULES, e.name, 'ts', 'src');
      try {
        return pageFiles(src);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
      }
    });
  // Each console kind has its own paths, so two files may declare one path: no path check here.
  return Promise.all(files.map(async (file): Promise<PageEntry> => ({ page: pageModuleOf(relative(MODULES, file), await import(pathToFileURL(file).href)) })));
}

/** The `<kind>:<icon>` of every icon that two top entries of one console kind share. */
function sharedIcons(pages: readonly PageEntry[]): string[] {
  const kinds = [...new Set(pages.flatMap((p) => p.page.meta.kinds ?? ['operator']))];
  const leaves = pages.flatMap((p) => (p.page.meta.permission === null ? [] : [p.page.meta.permission]));
  const features = pages.flatMap((p) => (p.page.meta.feature === undefined ? [] : [p.page.meta.feature]));
  return kinds.flatMap((kind) => {
    const table = buildRouteTable({ pages, permissions: leaves, modules: [], tenant: false, kind, features });
    const icons = table.nav.flatMap((g) => g.entries.map((e) => ('item' in e ? e.item.icon : e.parent.icon))).flatMap((icon) => (icon === undefined ? [] : [lucideName(icon)]));
    return [...new Set(icons.filter((icon, i) => icons.indexOf(icon) !== i))].map((icon) => `${kind}:${icon}`);
  });
}

describe('the icons of the console sidebar', () => {
  it('give no two top entries of one console the same icon', async () => {
    const shared = sharedIcons([...(await modulePages()), ...uiElementPages(stories)]).sort();
    expect(shared.filter((s) => !SHARED_TODAY.includes(s))).toEqual([]);
    expect(SHARED_TODAY.filter((s) => !shared.includes(s))).toEqual([]);
  });
});

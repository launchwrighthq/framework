// The kit owns every loading placeholder. A source file outside the kit fails when it imports
// Skeleton or Spinner from the kit, uses an lw-skeleton class, or renders a "Loading" text, unless
// the allow list still names it. The kit placeholders (ListSkeleton, ChartSkeleton, TableSkeleton,
// MapSkeleton, BlockSkeleton) and a Button with `loading` pass.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const ALLOW_LIST = join('tools', 'fixtures', 'loaders', 'allowed.txt');
/** The allow list only shrinks. The console start screen is the one entry left. */
const ALLOWED_MAX = 1;
const KIT = join('modules', 'ui', 'ts', 'src');
const SOURCE = /\.(?:tsx|mts|ts|jsx)$/;
const KIT_IMPORT = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]@launchwrighthq\/ui(?:\/react|\/solid)?['"]/g;
const LOADERS = new Set(['Skeleton', 'Spinner']);
const SKELETON_CLASS = /\blw-skeleton\b/;
/** A JSX text or a string that starts with the word Loading. */
const LOADING_TEXT = /(?:>\s*|['"`])Loading\b/;

export type LoaderKind = 'import' | 'class' | 'text';

function files(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist') files(path, out);
    } else if (SOURCE.test(entry.name)) out.push(path);
  }
  return out;
}

/** The source folders: `ts/src` of each module and `src` of each playground app. */
function sourceDirs(root: string): string[] {
  const under = (parent: string, tail: string[]): string[] =>
    existsSync(join(root, parent)) ? readdirSync(join(root, parent)).map((name) => join(root, parent, name, ...tail)) : [];
  return [...under('modules', ['ts', 'src']), ...under(join('playground', 'apps'), ['src'])].filter((dir) => relative(root, dir) !== KIT);
}

/** The names a file imports from the kit. An `X as Y` import counts as X. */
function kitNames(text: string): string[] {
  return [...text.matchAll(KIT_IMPORT)].flatMap((m) =>
    (m[1] ?? '')
      .split(',')
      .map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0] ?? '')
      .filter((name) => name !== ''),
  );
}

/** The loader kinds of one file: a Skeleton or Spinner import, an lw-skeleton class, a Loading text in a component file. */
export function loaderKinds(file: string, text: string): LoaderKind[] {
  const kinds: LoaderKind[] = [];
  if (kitNames(text).some((name) => LOADERS.has(name))) kinds.push('import');
  if (SKELETON_CLASS.test(text)) kinds.push('class');
  if (/\.[jt]sx$/.test(file) && LOADING_TEXT.test(text)) kinds.push('text');
  return kinds;
}

/** Each source file outside the kit that draws a loader of its own, as `<path> <kinds>`, relative to `root`. */
function ownLoaders(root: string): string[] {
  return sourceDirs(root)
    .flatMap((dir) => files(dir))
    .flatMap((file) => {
      const kinds = loaderKinds(file, readFileSync(file, 'utf8'));
      return kinds.length === 0 ? [] : [`${relative(root, file)} ${kinds.join(',')}`];
    })
    .sort();
}

function allowList(): string[] {
  return readFileSync(join(ROOT, ALLOW_LIST), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => line.split(' ')[0] as string);
}

describe('ownLoaders', () => {
  it('finds no loader of its own outside the kit and the allow list, and no stale entry in it', () => {
    const found = ownLoaders(ROOT).map((line) => line.split(' ')[0] as string);
    const allowed = allowList();
    expect({ unlisted: ownLoaders(ROOT).filter((line) => !allowed.includes(line.split(' ')[0] as string)), stale: allowed.filter((f) => !found.includes(f)) }).toEqual({
      unlisted: [],
      stale: [],
    });
  });

  it('keeps the allow list at its size or below', () => {
    expect(allowList().length).toBeLessThanOrEqual(ALLOWED_MAX);
  });

  it('reports a planted Skeleton, an lw-skeleton class and a Loading text, and passes the kit placeholders', async () => {
    const root = await tmpDir();
    const pages = join(root, 'modules', 'shop', 'ts', 'src', 'console', 'services');
    const kit = join(root, 'modules', 'ui', 'ts', 'src', 'react', 'services');
    await mkdir(pages, { recursive: true });
    await mkdir(kit, { recursive: true });
    await writeFile(join(pages, 'orders.page.tsx'), "import { Card, Skeleton } from '@launchwrighthq/ui/react';\nexport default () => <Card><Skeleton height=\"20px\" /></Card>;\n");
    await writeFile(join(pages, 'items.page.tsx'), 'export default () => <span className="lw-skeleton" />;\n');
    await writeFile(join(pages, 'item.page.tsx'), 'export default () => <p aria-busy="true">Loading the item.</p>;\n');
    await writeFile(join(pages, 'spin.page.tsx'), "import { type Spinner as S } from '@launchwrighthq/ui/solid';\nexport type X = S;\n");
    await writeFile(
      join(pages, 'stock.page.tsx'),
      "import { BarList } from '@launchwrighthq/console/react';\nimport { Button, ListSkeleton, TableSkeleton } from '@launchwrighthq/ui/react';\n" +
        'export default () => <><BarList loading rows={[]} label="Stock" /><ListSkeleton /><Button loading>Save</Button><p>{isLoading ? 1 : 2}</p></>;\n',
    );
    await writeFile(join(kit, 'display.tsx'), "export const x = <span className=\"lw-skeleton\" aria-label={'Loading'} />;\n");
    expect(ownLoaders(root)).toEqual([
      'modules/shop/ts/src/console/services/item.page.tsx text',
      'modules/shop/ts/src/console/services/items.page.tsx class',
      'modules/shop/ts/src/console/services/orders.page.tsx import',
      'modules/shop/ts/src/console/services/spin.page.tsx import',
    ]);
  });

  it('reads a Loading text only in a component file', () => {
    expect(loaderKinds('i18n.mts', "export const EN = { 'app.loading': 'Loading the app' };")).toEqual([]);
    expect(loaderKinds('bots.page.tsx', "return <p>{poll.error ? poll.error.message : 'Loading'}</p>;")).toEqual(['text']);
  });
});

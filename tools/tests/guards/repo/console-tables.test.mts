// DataGrid is the one table of the console. A console page or a console component that writes its
// own `<table>` element fails, whatever its class, unless the allow list still names its file.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const ALLOW_LIST = join('tools', 'fixtures', 'console-tables', 'allowed.txt');
/** The allow list only shrinks, and it is empty: every console page draws a DataGrid. */
const ALLOWED_MAX = 0;
/** A `<table` element in JSX, with or without attributes. */
const RAW_TABLE = /<table[\s>/]/;
const SOURCE = /\.(?:tsx|mts)$/;
/**
 * The table components that own a `<table>` element: DataGrid. The kit table placeholder
 * (`TableSkeleton` of `@launchwrighthq/ui`) lives outside the console folders and draws no
 * `<table>`.
 */
const TABLE_COMPONENTS: readonly string[] = ['modules/console/ts/src/react/services/grid-table.tsx'];

function files(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files(path, out);
    else if (SOURCE.test(entry.name)) out.push(path);
  }
  return out;
}

/** The console folders: `src/console` of each module (its pages), and `src/react` of the console module (its components). */
function consoleDirs(root: string): string[] {
  const modules = join(root, 'modules');
  if (!existsSync(modules)) return [];
  const pages = readdirSync(modules).map((m) => join(modules, m, 'ts', 'src', 'console'));
  return [...pages, join(modules, 'console', 'ts', 'src', 'react')];
}

/** Each console source file that writes a `<table>` element outside the table components, relative to `root`. */
function rawConsoleTables(root: string): string[] {
  return consoleDirs(root)
    .flatMap((dir) => files(dir))
    .map((file) => relative(root, file).split(sep).join('/'))
    .filter((file) => !TABLE_COMPONENTS.includes(file))
    .filter((file) => RAW_TABLE.test(readFileSync(join(root, file), 'utf8')))
    .sort();
}

function allowList(): string[] {
  return readFileSync(join(ROOT, ALLOW_LIST), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => line.split(' ')[0] as string);
}

describe('rawConsoleTables', () => {
  it('finds no raw console table outside the allow list, and no stale entry in it', () => {
    const found = rawConsoleTables(ROOT);
    const allowed = allowList();
    expect({ unlisted: found.filter((f) => !allowed.includes(f)), stale: allowed.filter((f) => !found.includes(f)) }).toEqual({ unlisted: [], stale: [] });
  });

  it('keeps the allow list at its size or below', () => {
    expect(allowList().length).toBeLessThanOrEqual(ALLOWED_MAX);
  });

  it('reports a planted table of any class in a page or a component, and passes DataGrid and a page that draws it', async () => {
    const root = await tmpDir();
    const pages = join(root, 'modules', 'shop', 'ts', 'src', 'console', 'services');
    const components = join(root, 'modules', 'console', 'ts', 'src', 'react', 'services');
    await mkdir(pages, { recursive: true });
    await mkdir(components, { recursive: true });
    await writeFile(join(pages, 'orders.page.tsx'), 'export default () => <table className="lw-console-table" aria-label="Orders" />;\n');
    await writeFile(join(pages, 'rates.page.tsx'), 'export default () => (\n  <table className="lw-console-rates">\n    <tbody />\n  </table>\n);\n');
    await writeFile(join(pages, 'bare.page.tsx'), 'export default () => <table><tbody /></table>;\n');
    await writeFile(join(pages, 'items.page.tsx'), 'export default () => <DataGrid id="items" label="Items" rows={[]} plain columns={[]} rowKey={(r) => r.id} />;\n');
    await writeFile(join(components, 'matrix.tsx'), 'export const Matrix = () => <table aria-label="Matrix" />;\n');
    await writeFile(join(components, 'grid-table.tsx'), 'export const GridTable = () => <table className="lw-console-table" />;\n');
    expect(rawConsoleTables(root)).toEqual([
      'modules/console/ts/src/react/services/matrix.tsx',
      'modules/shop/ts/src/console/services/bare.page.tsx',
      'modules/shop/ts/src/console/services/orders.page.tsx',
      'modules/shop/ts/src/console/services/rates.page.tsx',
    ]);
  });
});

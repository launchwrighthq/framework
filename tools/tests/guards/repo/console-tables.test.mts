// DataGrid is the one table of the console. A console page that writes its own
// `<table className="lw-console-table">` fails, unless the allow list still names its file.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const ALLOW_LIST = join('tools', 'fixtures', 'console-tables', 'allowed.txt');
/** The allow list only shrinks, and it is empty: every console page draws a DataGrid. */
const ALLOWED_MAX = 0;
const RAW_TABLE = /<table\b[^>]*className=["'{][^>]*\blw-console-table\b/;
const SOURCE = /\.(?:tsx|mts)$/;

function files(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files(path, out);
    else if (SOURCE.test(entry.name)) out.push(path);
  }
  return out;
}

/** The console page folders: `src/console` of each module, the pages of the console module included. */
function consoleDirs(root: string): string[] {
  const modules = join(root, 'modules');
  if (!existsSync(modules)) return [];
  return readdirSync(modules).map((m) => join(modules, m, 'ts', 'src', 'console'));
}

/** Each console source file that writes a raw `lw-console-table`, relative to `root`. */
function rawConsoleTables(root: string): string[] {
  return consoleDirs(root)
    .flatMap((dir) => files(dir))
    .filter((file) => RAW_TABLE.test(readFileSync(file, 'utf8')))
    .map((file) => relative(root, file))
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

  it('reports a planted raw table and passes a page that draws a DataGrid', async () => {
    const root = await tmpDir();
    const dir = join(root, 'modules', 'shop', 'ts', 'src', 'console', 'services');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'orders.page.tsx'), 'export default () => <table className="lw-console-table" aria-label="Orders" />;\n');
    await writeFile(join(dir, 'items.page.tsx'), 'export default () => <DataGrid id="items" label="Items" rows={[]} plain columns={[]} rowKey={(r) => r.id} />;\n');
    expect(rawConsoleTables(root)).toEqual(['modules/shop/ts/src/console/services/orders.page.tsx']);
  });
});

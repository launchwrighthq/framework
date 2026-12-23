// The kit has its own date fields. A console page or a console component that draws a native date
// input fails here: `type="date"`, `datetime-local`, `month`, `week` or `time`. Use `DateField` of
// `@launchwrighthq/console/react`, or `DateInput` and `DateRangeFilter` of `@launchwrighthq/ui/react`.
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

/** An attribute `type="date"` or `type={'date'}`. */
const ATTRIBUTE = /\btype\s*=\s*\{?\s*["'`](?:date|datetime-local|month|week|time)["'`]/;
/** A prop `type: 'date'`. It counts in a file that draws, because a table of data types holds it too. */
const PROP = /\btype\s*:\s*["'`](?:date|datetime-local|month|week|time)["'`]/;
const SOURCE = /\.(?:tsx|mts)$/;
const SKIP = new Set(['node_modules', 'dist', 'tests', '.lw']);

/** True when the source `text` of `file` draws a native date input. */
const drawsNative = (file: string, text: string): boolean => ATTRIBUTE.test(text) || (PROP.test(text) && (file.endsWith('.tsx') || text.includes('createElement(')));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : files(path);
    return SOURCE.test(entry.name) ? [path] : [];
  });
}

/** The source files under `modules/` and the playground apps of `root` that draw a native date input. */
function nativeDateInputs(root: string): string[] {
  return ['modules', 'playground/apps']
    .flatMap((dir) => files(join(root, dir)))
    .filter((file) => drawsNative(file, readFileSync(file, 'utf8')))
    .map((file) => relative(root, file).split(sep).join('/'))
    .sort();
}

describe('nativeDateInputs', () => {
  it('finds no native date input in a module or a playground app', () => {
    expect(nativeDateInputs(ROOT)).toEqual([]);
  });

  it('reports each native form and passes the kit fields and a table of data types', async () => {
    const root = await tmpDir();
    const page = async (path: string, text: string): Promise<void> => {
      const file = join(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    };
    const pages = 'modules/shop/ts/src/console/services';
    await page(`${pages}/date.page.tsx`, 'export default () => <input type="date" />;\n');
    await page(`${pages}/time.page.tsx`, "export default () => <Input type={'datetime-local'} />;\n");
    await page(`${pages}/props.page.tsx`, "export default () => createElement('input', { type: 'month' });\n");
    await page(`${pages}/kit.page.tsx`, 'export default () => <><DateField label="Start" /><input type="text" /><Grid type="date-range" /></>;\n');
    await page('modules/shop/ts/src/services/fields.mts', "export const FIELDS = { sentAt: { type: 'time', meaning: 'The time of the request.' } };\n");
    await page('playground/apps/admin/src/main.tsx', 'export default () => <input type="week" />;\n');
    expect(nativeDateInputs(root)).toEqual([
      'modules/shop/ts/src/console/services/date.page.tsx',
      'modules/shop/ts/src/console/services/props.page.tsx',
      'modules/shop/ts/src/console/services/time.page.tsx',
      'playground/apps/admin/src/main.tsx',
    ]);
  });
});

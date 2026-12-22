import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { temp } from '../../support/cli.mts';

const PAGE = `import { BarList, type ChartRow, StackedBars, StatStrip } from '@launchwrighthq/console/react';
import { Button, QrCode } from '@launchwrighthq/ui/react';
import {
  defineTheme,
  type ThemeTokens,
} from '@launchwrighthq/ui';
import { QrCode as Code } from "@launchwrighthq/ui/solid";
`;

const PAGE_WANT = `import { BarList, StatStrip } from '@launchwrighthq/console/react';
import { type ChartRow, StackedBars } from '@launchwrighthq/console/react/charts';
import { Button } from '@launchwrighthq/ui/react';
import { QrCode } from '@launchwrighthq/ui/react/qr';
import { type ThemeTokens } from '@launchwrighthq/ui';
import { defineTheme } from '@launchwrighthq/ui/theme';
import { QrCode as Code } from "@launchwrighthq/ui/solid/qr";
`;

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.40.0/010-kit-subpaths.mjs', import.meta.url));

async function project(file: string, text: string): Promise<{ root: string; read: () => Promise<string> }> {
  const root = await temp();
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
  return { root, read: () => readFile(join(root, file), 'utf8') };
}

async function run(root: string): Promise<string[]> {
  const codemod = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await codemod({ root, from: '0.39.1', to: '0.40.0', out: (line: string) => lines.push(line) });
  return lines;
}

describe('codemod 0.40.0 kit subpaths', () => {
  it('moves each chart, QR and theme name to its subpath, and changes nothing on a second run', async () => {
    const page = await project('apps/console/src/a.page.tsx', PAGE);
    expect(await run(page.root)).toEqual(['0.40.0 kit subpaths: moved the names of 4 statements in apps/console/src/a.page.tsx']);
    expect(await page.read()).toBe(PAGE_WANT);
    expect(await run(page.root)).toEqual([]);
    expect(await page.read()).toBe(PAGE_WANT);
  });

  it('leaves the figures that draw without recharts on the root', async () => {
    const text = "import { BarList, Compare, CounterGroup, RangeSelect, StatStrip } from '@launchwrighthq/console/react';\n";
    const page = await project('src/b.tsx', text);
    expect(await run(page.root)).toEqual([]);
    expect(await page.read()).toBe(text);
  });

  it('moves the dashboard board and leaves the widget definitions on the root', async () => {
    const page = await project('src/d.tsx', "import { defineWidget, WidgetBoard, WidgetContext } from '@launchwrighthq/console/react';\n");
    expect(await run(page.root)).toEqual(['0.40.0 kit subpaths: moved the names of 1 statement in src/d.tsx']);
    expect(await page.read()).toBe("import { defineWidget, WidgetContext } from '@launchwrighthq/console/react';\nimport { WidgetBoard } from '@launchwrighthq/console/react/board';\n");
  });

  it('reports a namespace import that reads a moved name', async () => {
    const page = await project('src/c.tsx', "import * as kit from '@launchwrighthq/ui/react';\nexport const Code = kit.QrCode;\n");
    expect(await run(page.root)).toEqual(['0.40.0 kit subpaths: src/c.tsx reads kit.QrCode: import it from @launchwrighthq/ui/react/qr by hand']);
  });
});

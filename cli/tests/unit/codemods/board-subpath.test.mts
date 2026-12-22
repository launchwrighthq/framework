import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { temp } from '../../support/cli.mts';

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.41.0/010-board-subpath.mjs', import.meta.url));

/** Runs the codemod on a project with one file `a.tsx`, and gives its lines and the new text. */
async function run(text: string): Promise<{ lines: string[]; text: string }> {
  const root = await temp();
  await writeFile(join(root, 'a.tsx'), text);
  const codemod = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await codemod({ root, from: '0.40.0', to: '0.41.0', out: (line) => lines.push(line) });
  return { lines, text: await readFile(join(root, 'a.tsx'), 'utf8') };
}

const WANT = "import { defineWidget, WidgetContext } from '@launchwrighthq/console/react';\nimport { WidgetBoard as Board } from '@launchwrighthq/console/react/board';\n";

describe('codemod 0.41.0 board subpath', () => {
  it('moves the board and leaves the widget definitions on the root', async () => {
    const { lines, text } = await run("import { defineWidget, WidgetBoard as Board, WidgetContext } from '@launchwrighthq/console/react';\n");
    expect(lines).toEqual(['0.41.0 board subpath: moved WidgetBoard in a.tsx']);
    expect(text).toBe(WANT);
  });

  it('changes nothing in a file that it moved before', async () => {
    expect(await run(WANT)).toEqual({ lines: [], text: WANT });
  });

  it('reports a namespace import that reads the board', async () => {
    const text = "import * as kit from '@launchwrighthq/console/react';\nexport const Board = kit.WidgetBoard;\n";
    expect(await run(text)).toEqual({ lines: ['0.41.0 board subpath: a.tsx reads kit.WidgetBoard: import it from @launchwrighthq/console/react/board by hand'], text });
  });
});

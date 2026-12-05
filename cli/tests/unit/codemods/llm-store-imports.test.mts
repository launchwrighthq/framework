import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

const MAIN = `import { createApp } from '@launchwrighthq/kernel';
import { LLM, llmConfig, llmProvider } from '@launchwrighthq/llm';
import { llmConsole } from '@launchwrighthq/llm/console';
export { type CallRow, LLM_CALLS } from "@launchwrighthq/llm";
`;

const MAIN_WANT = `import { createApp } from '@launchwrighthq/kernel';
import { LLM, llmConfig } from '@launchwrighthq/llm';
import { llmProvider } from '@launchwrighthq/llm/store';
import { llmConsole } from '@launchwrighthq/llm/console';
export { type CallRow, LLM_CALLS } from "@launchwrighthq/llm/store";
`;

const TEST = `import type { DbLedger as Ledger } from '@launchwrighthq/llm';
import {
  FakeChatDriver,
  createLlmTestDb,
} from '@launchwrighthq/llm/testing';
`;

const TEST_WANT = `import type { DbLedger as Ledger } from '@launchwrighthq/llm/store';
import { FakeChatDriver } from '@launchwrighthq/llm/testing';
import { createLlmTestDb } from '@launchwrighthq/llm/store/testing';
`;

const CALL_PATH = `import { FakeChatDriver, LlmManager, llmEnvConfig, MemoryLedger } from '@launchwrighthq/llm';
import { promptFileTests } from '@launchwrighthq/llm/testing';
`;

async function project(files: Record<string, string>): Promise<string> {
  const root = await temp();
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  return root;
}

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.7.0/010-llm-store-imports.mjs', import.meta.url));

async function run(root: string): Promise<string[]> {
  const codemod = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await codemod({ root, from: '0.5.1', to: '0.7.0', out: (line: string) => lines.push(line) });
  return lines;
}

describe('codemod 0.7.0 llm store imports', () => {
  it('moves the store names to the store subpath and splits a mixed statement', async () => {
    const root = await project({ 'apps/api/src/main.mts': MAIN, 'apps/api/tests/unit/ledger.test.mts': TEST });
    expect(await run(root)).toEqual([
      '0.7.0 llm store imports: moved the store names of 2 statements in apps/api/src/main.mts',
      '0.7.0 llm store imports: moved the store names of 2 statements in apps/api/tests/unit/ledger.test.mts',
    ]);
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN_WANT);
    expect(await readFile(join(root, 'apps/api/tests/unit/ledger.test.mts'), 'utf8')).toBe(TEST_WANT);
  });

  it('leaves the call-path imports of the root and the test kit alone', async () => {
    const root = await project({ 'src/bot.mts': CALL_PATH });
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'src/bot.mts'), 'utf8')).toBe(CALL_PATH);
  });

  it('changes nothing on a second run', async () => {
    const root = await project({ 'apps/api/src/main.mts': MAIN });
    await run(root);
    expect(await run(root)).toEqual([]);
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN_WANT);
  });

  it('reports a namespace import that reads a store name', async () => {
    const root = await project({ 'src/wire.mts': "import * as llm from '@launchwrighthq/llm';\nexport const providers = [llm.llmProvider];\n" });
    expect(await run(root)).toEqual(['0.7.0 llm store imports: src/wire.mts reads llm.llmProvider: import it from @launchwrighthq/llm/store by hand']);
  });

  it('runs from lw upgrade to 0.7.0', async () => {
    const root = await project({
      'launchwright.config.ts': "import { defineConfig } from '@launchwrighthq/kernel';\n\nexport default defineConfig({ name: 'shop', modules: { llm: {} } });\n",
      'apps/api/src/main.mts': MAIN,
      'package.json': `${JSON.stringify({ name: 'shop', version: '1.0.0', dependencies: { '@launchwrighthq/llm': '^0.5.1' } }, null, 2)}\n`,
    });
    const io = capture();
    expect(await main(['upgrade', '--to', '0.7.0', '--no-install', '--no-backfill'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('codemod  0.7.0/010-llm-store-imports.mjs');
    expect(await readFile(join(root, 'apps/api/src/main.mts'), 'utf8')).toBe(MAIN_WANT);
  });
});

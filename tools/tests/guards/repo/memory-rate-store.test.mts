// No module source outside `ratelimit` holds a module-level memory rate store. Such a store counts
// in one process and is shared by every app of that process, so each replica of a deployed app
// would count on its own. A rate user reads `RATE_STORE` (`RateStore` in Python) from the container.
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

/** The one module that owns the memory store of rates. */
const OWNER = 'ratelimit';
const SKIP = new Set(['node_modules', '__pycache__', 'dist', '.venv', '.lw']);
/** A top-level `const x = new MemoryRateStore(...)`, a memory store driver included. */
const TS_STORE = /^(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*(?::[^=\n]+)?=\s*new\s+\w*Memory\w*Rate\w*Store\w*\s*[(<]/gm;
/** A top-level `x = MemoryRateStore()` of a Python module. */
const PY_STORE = /^[A-Za-z_]\w*\s*(?::[^=\n]+)?=\s*\w*Memory\w*Rate\w*Store\w*\s*\(/gm;

/** The source files of `modules/<m>/<ts|py>/src` under `root`, except the owner module. */
function moduleSources(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(path);
      } else if (/\.(?:mts|ts|tsx|py)$/.test(entry.name)) out.push(path);
    }
  };
  const modules = join(root, 'modules');
  for (const m of readdirSync(modules)) {
    if (m === OWNER) continue;
    for (const runtime of ['ts', 'py']) {
      const src = join(modules, m, runtime, 'src');
      if (existsSync(src)) walk(src);
    }
  }
  return out;
}

/** Each `<file>:<line>` that holds a module-level memory rate store. */
function memoryRateStores(root: string): string[] {
  const found: string[] = [];
  for (const file of moduleSources(root)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(file.endsWith('.py') ? PY_STORE : TS_STORE)) {
      found.push(`${relative(root, file)}:${text.slice(0, m.index).split('\n').length}`);
    }
  }
  return found.sort();
}

describe('memoryRateStores', () => {
  it('finds no module-level memory rate store outside ratelimit', () => {
    expect(memoryRateStores(ROOT)).toEqual([]);
  });

  it('reports a planted TS and Python store and skips the owner and an instance field', async () => {
    const root = await tmpDir();
    const plant = async (path: string, text: string): Promise<void> => {
      await mkdir(join(root, path, '..'), { recursive: true });
      await writeFile(join(root, path), text);
    };
    await plant('modules/api/ts/src/services/endpoint.mts', "import { x } from 'y';\nconst fallbackStore = new MemoryRateStore();\n");
    await plant('modules/http/py/src/launchwright/http/services/rate.py', 'import x\n\n_fallback_store: RateStore = MemoryRateStore()\n');
    await plant('modules/auth/ts/src/services/limits.mts', 'class A {\n  private readonly store = new MemoryRateStore();\n}\n');
    await plant('modules/ratelimit/ts/src/services/stores.mts', 'const memory = new MemoryRateStoreDriver();\n');
    expect(memoryRateStores(root)).toEqual(['modules/api/ts/src/services/endpoint.mts:2', 'modules/http/py/src/launchwright/http/services/rate.py:3']);
  });
});

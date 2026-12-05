// A module source file opens a database connection only through an injected `connect`, so a
// caller can pass a pool or its own transaction. The `db` module owns the connections, and the
// `testing` module and the `testing/` folders open test databases.
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

/** The modules that may connect on their own. */
const OWNERS = new Set(['db', 'testing']);
const SKIP = new Set(['node_modules', '__pycache__', 'dist', '.venv', '.lw', 'testing']);
/** A psycopg connect call: `psycopg.connect(`, `psycopg.Connection.connect(` or `psycopg.AsyncConnection.connect(`. */
const PY_CONNECT = /\bpsycopg\.(?:Async)?(?:Connection\.)?connect\(/g;
/** A parameter `connect: <type>` of a function or a constructor. */
const PY_INJECTED = /\bconnect:\s*[A-Za-z]/;
/** A `pg` pool or client built by hand. */
const TS_CONNECT = /\bnew\s+pg\.(?:Pool|Client)\s*\(/g;

/** The source files of `modules/<m>/<ts|py>/src` under `root`, except the owner modules and `testing/` folders. */
function moduleSources(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(path);
      } else if (/\.(?:mts|ts|py)$/.test(entry.name)) out.push(path);
    }
  };
  const modules = join(root, 'modules');
  for (const m of readdirSync(modules)) {
    if (OWNERS.has(m)) continue;
    for (const runtime of ['ts', 'py']) {
      const src = join(modules, m, runtime, 'src');
      if (existsSync(src)) walk(src);
    }
  }
  return out;
}

/** Each `<file>:<line>` that connects to the database with no injected `connect`. */
function directConnects(root: string): string[] {
  const found: string[] = [];
  for (const file of moduleSources(root)) {
    const text = readFileSync(file, 'utf8');
    const python = file.endsWith('.py');
    if (python && PY_INJECTED.test(text)) continue;
    for (const m of text.matchAll(python ? PY_CONNECT : TS_CONNECT)) {
      found.push(`${relative(root, file).split(sep).join('/')}:${text.slice(0, m.index).split('\n').length}`);
    }
  }
  return found.sort();
}

describe('directConnects', () => {
  it('finds no module source that connects without an injected connect', () => {
    expect(directConnects(ROOT)).toEqual([]);
  });

  it('reports a planted connect and skips an injected one, an owner and a testing folder', async () => {
    const root = await tmpDir();
    const plant = async (path: string, text: string): Promise<void> => {
      await mkdir(join(root, path, '..'), { recursive: true });
      await writeFile(join(root, path), text);
    };
    await plant('modules/llm/py/src/launchwright/llm/services/ledger.py', 'import psycopg\n\nasync def record():\n    await psycopg.AsyncConnection.connect(URL)\n');
    await plant('modules/audit/ts/src/services/log.mts', "import pg from 'pg';\nconst pool = new pg.Pool({});\n");
    await plant('modules/cache/py/src/launchwright/cache/drivers/cache/database.py', 'def __init__(self, connect: Connect | None = None):\n    psycopg.AsyncConnection.connect(URL)\n');
    await plant('modules/db/py/src/launchwright/db/services/migrations.py', 'psycopg.connect(URL)\n');
    await plant('modules/queue/py/src/launchwright/queue/testing/bind.py', 'psycopg.connect(URL)\n');
    expect(directConnects(root)).toEqual(['modules/audit/ts/src/services/log.mts:2', 'modules/llm/py/src/launchwright/llm/services/ledger.py:4']);
  });
});

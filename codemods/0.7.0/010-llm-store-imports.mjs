// 0.7.0 moves the database parts of `@launchwrighthq/llm` to the subpath `@launchwrighthq/llm/store`.
// This codemod moves each named import and re-export of those names from the
// root to `/store`, and `createLlmTables` and `createLlmTestDb` from `/testing` to `/store/testing`.
// A statement that also names call-path exports splits in two. A namespace import that reads a
// store name is reported for a manual edit. It is safe to run twice.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const MOVES = {
  '@launchwrighthq/llm': {
    to: '@launchwrighthq/llm/store',
    names: new Set([
      'llmProvider',
      'llmCommand',
      'LlmCommandOptions',
      'llmCalls',
      'llmPrices',
      'llmPrompts',
      'llmTables',
      'DbLedger',
      'PriceBook',
      'PromptOverrides',
      'CallLog',
      'CallFilter',
      'CallRow',
      'CallTotals',
      'LLM_PRICES',
      'LLM_PROMPT_OVERRIDES',
      'LLM_CALLS',
    ]),
  },
  '@launchwrighthq/llm/testing': { to: '@launchwrighthq/llm/store/testing', names: new Set(['createLlmTables', 'createLlmTestDb']) },
};

const SOURCE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage']);
const NAMED = /^([ \t]*)(import|export)(\s+type)?\s*\{([^}]*)\}\s*from\s*(['"])(@launchwrighthq\/llm(?:\/testing)?)\5(;?)/gm;
const NAMESPACE = /import\s+\*\s+as\s+(\w+)\s+from\s+['"]@launchwrighthq\/llm['"]/g;

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (SOURCE.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(path);
  }
  return out.sort();
}

/** The exported name of one specifier: `type X as Y` gives `X`. */
function nameOf(spec) {
  return spec
    .replace(/^type\s+/, '')
    .split(/\s+as\s+/)[0]
    .trim();
}

/** The text with each named statement of a moved name rewritten, and the count of statements. */
export function moveImports(text) {
  let count = 0;
  const next = text.replace(NAMED, (whole, indent, keyword, type, list, quote, from, semi) => {
    const move = MOVES[from];
    const specs = list
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    const moved = specs.filter((s) => move.names.has(nameOf(s)));
    if (moved.length === 0) return whole;
    count += 1;
    const kept = specs.filter((s) => !move.names.has(nameOf(s)));
    const line = (names, path) => `${indent}${keyword}${type ?? ''} { ${names.join(', ')} } from ${quote}${path}${quote}${semi}`;
    return kept.length === 0 ? line(moved, move.to) : `${line(kept, from)}\n${line(moved, move.to)}`;
  });
  return { text: next, count };
}

/** The store names that a namespace import of the root reads, such as `llm.llmProvider`. */
function namespaceReads(text) {
  const out = [];
  for (const m of text.matchAll(NAMESPACE)) {
    for (const name of MOVES['@launchwrighthq/llm'].names) if (text.includes(`${m[1]}.${name}`)) out.push(`${m[1]}.${name}`);
  }
  return out;
}

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function llmStoreImports(ctx) {
  const say = (line) => ctx.out(`0.7.0 llm store imports: ${line}`);
  for (const file of sourceFiles(ctx.root)) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('@launchwrighthq/llm')) continue;
    const rel = relative(ctx.root, file);
    const { text: next, count } = moveImports(text);
    if (count > 0) {
      writeFileSync(file, next);
      say(`moved the store names of ${count} statement${count === 1 ? '' : 's'} in ${rel}`);
    }
    for (const read of namespaceReads(next)) say(`${rel} reads ${read}: import it from @launchwrighthq/llm/store by hand`);
  }
}

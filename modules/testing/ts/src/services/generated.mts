// The files that `lw make:test`, `lw make:contract` and `lw make:fixture` write, and the names they derive.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { camel, pascal, snake } from '@launchwrighthq/kernel/text';
import { parse } from 'smol-toml';

/** One file of a generator. `path` is relative to the root, with `/` separators. */
export interface GeneratedFile {
  path: string;
  text: string;
  /**
   * What happens when the file exists: `skip` keeps it, a function returns the new text (or null
   * to keep the file). Without it, an existing file stops the generator before any write.
   */
  existing?: 'skip' | ((current: string) => string | null);
}

/** A generator error that the command prints as one line, exit code 2. */
export function makeError(message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('testing.make', message, { context });
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (cause) {
    throw new LaunchwrightError('testing.make', `Cannot read ${path}.`, { cause, context: { path } });
  }
}

/** Reads `module.toml` of `dir`; an empty object when the file is missing. */
export function readManifest(dir: string): Record<string, unknown> {
  const file = join(dir, 'module.toml');
  if (!existsSync(file)) return {};
  try {
    return parse(read(file)) as Record<string, unknown>;
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('testing.make', `${file} is not valid TOML.`, { cause, context: { file } });
  }
}

export function readSource(path: string): string {
  return read(path);
}

/**
 * Writes `files` under `root` and prints `wrote <path>` or `updated <path>` for each. A file that
 * exists and has no `existing` rule stops the run before the first write, with `<path> exists; <hint>`.
 */
export function writeFiles(root: string, files: GeneratedFile[], out: (line: string) => void, hint: string): void {
  for (const f of files) {
    if (f.existing === undefined && existsSync(join(root, f.path))) throw makeError(`${f.path} exists; ${hint}`, { path: f.path });
  }
  for (const f of files) {
    const target = join(root, f.path);
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, f.text);
      out(`wrote ${f.path}`);
      continue;
    }
    if (typeof f.existing !== 'function') continue;
    const current = read(target);
    const next = f.existing(current);
    if (next === null || next === current) continue;
    writeFileSync(target, next);
    out(`updated ${f.path}`);
  }
}

export { camel, pascal, snake };

/** `send-digest` gives `SEND_DIGEST`. */
export function upper(name: string): string {
  return snake(name).toUpperCase();
}

/**
 * Inserts import lines after the last import statement of a TS or Python file, or at its top.
 * A line whose names the file already imports from the same module is left out.
 */
export function addImports(text: string, lines: string[], language: 'ts' | 'py'): string {
  const fresh = lines.filter((line) => !hasImport(text, line, language));
  if (fresh.length === 0) return text;
  const all = text.split('\n');
  if (language === 'py') return addPyImports(all, fresh).join('\n');
  let last = -1;
  let open = false;
  for (const [i, line] of all.entries()) {
    const starts = language === 'ts' ? /^import\b/.test(line) : /^(from|import)\s/.test(line);
    if (!open && starts) open = true;
    if (!open) continue;
    // A TS import ends with its `from '...'`; a Python import ends on its line, or at `)` when it opens `(`.
    const ends = language === 'ts' ? /(from\s*['"][^'"]+['"]|^import\s*['"][^'"]+['"]);?\s*$/.test(line) : (starts && !line.trimEnd().endsWith('(')) || /^\)/.test(line);
    if (ends) {
      open = false;
      last = i;
    }
  }
  all.splice(last + 1, 0, ...fresh);
  return all.join('\n');
}

/**
 * Python: each new import goes into the last block of top-level import lines at its sorted place,
 * so ruff's isort check (I001) still passes. A file without imports gets them at its top.
 */
function addPyImports(all: string[], fresh: string[]): string[] {
  const isImport = (line: string): boolean => /^(from|import)\s/.test(line) && !line.trimEnd().endsWith('(');
  let end = -1;
  for (const [i, line] of all.entries()) if (isImport(line)) end = i;
  if (end < 0) return [...[...fresh].sort(), ...all];
  let start = end;
  while (start > 0 && isImport(all[start - 1] as string)) start -= 1;
  const block = [...all.slice(start, end + 1), ...fresh].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return [...all.slice(0, start), ...block, ...all.slice(end + 1)];
}

const TS_IMPORT = /^import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/;
const PY_IMPORT = /^from\s+([\w.]+)\s+import\s+(.+)$/;

function bindingNames(list: string): string[] {
  return list
    .split(',')
    .map((n) => n.replace(/^\s*type\s+/, '').trim())
    .filter(Boolean);
}

function hasImport(text: string, line: string, language: 'ts' | 'py'): boolean {
  if (text.split('\n').includes(line)) return true;
  if (language === 'ts') {
    const m = TS_IMPORT.exec(line);
    if (m === null) return false;
    const wanted = bindingNames(m[1] as string);
    const from = m[2] as string;
    const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*['"]${from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}['"]`, 'g');
    const have = [...text.matchAll(re)].flatMap((x) => bindingNames(x[1] as string));
    return wanted.every((n) => have.includes(n));
  }
  const m = PY_IMPORT.exec(line);
  if (m === null) return false;
  const from = (m[1] as string).replace(/\./g, '\\.');
  const re = new RegExp(`^from\\s+${from}\\s+import\\s+(\\([^)]*\\)|[^\\n]+)`, 'gm');
  const have = [...text.matchAll(re)].flatMap((x) => bindingNames((x[1] as string).replace(/[()]/g, '')));
  return bindingNames(m[2] as string).every((n) => have.includes(n));
}

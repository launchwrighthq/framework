// Reads and edits the `modules` object of `launchwright.config.ts` as text, with no code run.
// `lw check` and tab completion read the module names this way; `lw add` and `lw remove` edit them.
import { CliError } from './registry.mts';

const OPEN: Record<string, string> = { '{': '}', '[': ']', '(': ')' };

/** The index after the string, template or comment that starts at `i`, or `i` when none starts there. */
export function skipToken(text: string, i: number): number {
  const c = text[i];
  if (c === '/' && text[i + 1] === '/') {
    const end = text.indexOf('\n', i);
    return end === -1 ? text.length : end;
  }
  if (c === '/' && text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2);
    return end === -1 ? text.length : end + 2;
  }
  if (c === '"' || c === "'" || c === '`') {
    let j = i + 1;
    while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
    return j + 1;
  }
  return i;
}

/** The index of the bracket that closes the one at `open`. */
export function matching(text: string, open: number): number {
  const stack: string[] = [];
  let i = open;
  while (i < text.length) {
    const skipped = skipToken(text, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const c = text[i] as string;
    if (OPEN[c]) stack.push(OPEN[c]);
    else if (c === stack.at(-1)) {
      stack.pop();
      if (stack.length === 0) return i;
    }
    i += 1;
  }
  throw new CliError('launchwright.config.ts has an unclosed bracket');
}

export interface Entry {
  key: string;
  /** The first character of the key. */
  start: number;
  /** The first character of the value. */
  valueStart: number;
  /** The index after the value, before any comma. */
  end: number;
}

/** The `key: value` entries of the object literal between `open` and its closing brace. */
export function entries(text: string, open: number): { entries: Entry[]; close: number } {
  const close = matching(text, open);
  const out: Entry[] = [];
  let i = open + 1;
  while (i < close) {
    for (;;) {
      if (i >= close) break;
      if (text[i] === '/' && skipToken(text, i) !== i) i = skipToken(text, i);
      else if (/[\s,]/.test(text[i] as string)) i += 1;
      else break;
    }
    if (i >= close) break;
    const start = i;
    const keyMatch = /^(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$-]*))\s*:/.exec(text.slice(i, close));
    let valueStart = i;
    let key = '';
    if (keyMatch) {
      key = keyMatch[1] ?? keyMatch[2] ?? keyMatch[3] ?? '';
      valueStart = i + keyMatch[0].length;
    }
    let j = valueStart;
    while (j < close && text[j] !== ',') {
      const skipped = skipToken(text, j);
      if (skipped !== j) j = skipped;
      else if (OPEN[text[j] as string]) j = matching(text, j) + 1;
      else j += 1;
    }
    let end = j;
    while (end > valueStart && /\s/.test(text[end - 1] as string)) end -= 1;
    if (key !== '') out.push({ key, start, valueStart, end });
    i = j + 1;
  }
  return { entries: out, close };
}

function rootCall(text: string): RegExpExecArray | null {
  return /defineConfig\s*\(\s*\{/.exec(text) ?? /export\s+default\s*\{/.exec(text);
}

/** True when the config text passes an object literal to `defineConfig(...)` or `export default`. */
export function hasRootObject(text: string): boolean {
  return rootCall(text) !== null;
}

/** The `{` of the object that `defineConfig(...)` or `export default` receives. */
export function rootObject(text: string): number {
  const call = rootCall(text);
  if (!call) throw new CliError('launchwright.config.ts has no defineConfig({ ... }) or export default { ... }');
  return call.index + call[0].length - 1;
}

function modulesEntry(text: string): { root: number; entry: Entry | undefined } {
  const root = rootObject(text);
  return { root, entry: entries(text, root).entries.find((e) => e.key === 'modules') };
}

/** The module names in `modules`, in file order. */
export function configModules(text: string): string[] {
  const { entry } = modulesEntry(text);
  if (!entry) return [];
  if (text[entry.valueStart + (/^\s*/.exec(text.slice(entry.valueStart))?.[0].length ?? 0)] !== '{') {
    throw new CliError('launchwright.config.ts: modules must be an object literal');
  }
  const open = text.indexOf('{', entry.valueStart);
  return entries(text, open).entries.map((e) => e.key);
}

export function keyText(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`;
}

export function lineIndent(text: string, index: number): string {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';
}

/** Adds `name: <value>` to `modules`. The text comes back unchanged when the module is there. */
export function addConfigModule(text: string, name: string, value = '{}'): string {
  const { root, entry } = modulesEntry(text);
  if (!entry) {
    const indent = `${lineIndent(text, root)}  `;
    const insert = `\n${indent}modules: {\n${indent}  ${keyText(name)}: ${value},\n${indent}},`;
    return text.slice(0, root + 1) + insert + text.slice(root + 1);
  }
  const open = text.indexOf('{', entry.valueStart);
  if (entries(text, open).entries.some((e) => e.key === name)) return text;
  return insertEntry(text, open, name, value);
}

/**
 * Adds `key: value` as the last entry of the object literal at `open`. A one-line object stays on
 * one line; otherwise the entry goes on its own line.
 */
export function insertEntry(text: string, open: number, key: string, value: string): string {
  const { entries: list, close } = entries(text, open);
  const outer = lineIndent(text, open);
  const last = list.at(-1);
  if (!last) return `${text.slice(0, open)}{\n${outer}  ${keyText(key)}: ${value},\n${outer}}${text.slice(close + 1)}`;
  if (!text.slice(open, close).includes('\n')) return `${text.slice(0, last.end)}, ${keyText(key)}: ${value}${text.slice(last.end)}`;
  const indent = lineIndent(text, last.start);
  const hasComma = text.slice(last.end, close).includes(',');
  const head = text.slice(0, last.end) + (hasComma ? text.slice(last.end, text.indexOf(',', last.end) + 1) : ',');
  const rest = text.slice(hasComma ? text.indexOf(',', last.end) + 1 : last.end);
  return `${head}\n${indent}${keyText(key)}: ${value},${rest}`;
}

/** The `{` of the object literal value of `entry`. Throws CliError that names `what` for any other value. */
export function objectAt(text: string, entry: Entry, what: string): number {
  const open = entry.valueStart + (/^\s*/.exec(text.slice(entry.valueStart))?.[0].length ?? 0);
  if (text[open] !== '{') throw new CliError(`launchwright.config.ts: ${what} must be an object literal`);
  return open;
}

/**
 * Sets the driver pick `drivers.<env>.<key>` to `driver` in each environment of `envs` and in each
 * environment that `drivers` names already. Adds `drivers` and an environment when they are absent.
 * Throws CliError when an environment picks a driver for `key` already.
 */
export function addDriverPick(text: string, key: string, driver: string, envs: string[]): string {
  const driversOf = (t: string): number | undefined => {
    const root = rootObject(t);
    const entry = entries(t, root).entries.find((e) => e.key === 'drivers');
    return entry === undefined ? undefined : objectAt(t, entry, 'drivers');
  };
  let out = text;
  if (driversOf(out) === undefined) out = insertEntry(out, rootObject(out), 'drivers', '{}');
  const named = entries(out, driversOf(out) as number).entries.map((e) => e.key);
  for (const env of [...new Set([...named, ...envs])]) {
    const open = driversOf(out) as number;
    const envEntry = entries(out, open).entries.find((e) => e.key === env);
    if (envEntry === undefined) {
      out = insertEntry(out, open, env, `{ ${keyText(key)}: ${quoted(driver)} }`);
      continue;
    }
    const envOpen = objectAt(out, envEntry, `drivers.${env}`);
    if (entries(out, envOpen).entries.some((e) => e.key === key)) throw new CliError(`launchwright.config.ts: drivers.${env}.${key} is set already; change it there`);
    out = insertEntry(out, envOpen, key, quoted(driver));
  }
  return out;
}

/**
 * Adds each line of `imports` that the text does not hold, after the last top-level `import` line
 * (else at the top). `[contributes] stub_imports` gives the lines that a stub config calls.
 */
export function addConfigImports(text: string, imports: string[]): string {
  const held = new Set(text.split('\n'));
  const missing = [...new Set(imports)].filter((line) => !held.has(line));
  if (missing.length === 0) return text;
  const last = [...text.matchAll(/^import [^\n]*;[ \t]*$/gm)].at(-1);
  const at = last === undefined ? 0 : last.index + last[0].length + 1;
  return text.slice(0, at) + missing.map((line) => `${line}\n`).join('') + text.slice(at);
}

/** True when `name` stands as an identifier in `text`. */
function usesName(text: string, name: string): boolean {
  return new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text);
}

/** Removes each line of `imports` whose imported names the rest of the text no longer uses. */
export function removeConfigImports(text: string, imports: string[]): string {
  let out = text;
  for (const line of new Set(imports)) {
    const lines = out.split('\n');
    const at = lines.indexOf(line);
    if (at === -1) continue;
    const rest = [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n');
    const names = (/^import (.+) from /.exec(line)?.[1]?.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((n) => n !== 'as' && n !== 'type');
    if (!names.some((n) => usesName(rest, n))) out = rest;
  }
  return out;
}

const KERNEL_IMPORT = /import\s*\{([^}]*)\}\s*from\s*'@launchwrighthq\/kernel';?/;

/**
 * Adds each name of `names` that the text calls (`<name>(`) to the import from
 * `@launchwrighthq/kernel`. Adds that import at the top when the file has none.
 */
export function addKernelImports(text: string, names: readonly string[]): string {
  const used = names.filter((n) => text.includes(`${n}(`));
  if (used.length === 0) return text;
  const found = KERNEL_IMPORT.exec(text);
  if (!found) return `import { ${used.join(', ')} } from '@launchwrighthq/kernel';\n${text}`;
  const have = (found[1] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  const missing = used.filter((n) => !have.includes(n));
  if (missing.length === 0) return text;
  const line = `import { ${[...have, ...missing].join(', ')} } from '@launchwrighthq/kernel';`;
  return text.slice(0, found.index) + line + text.slice(found.index + found[0].length);
}

/** `value` as a single-quoted TypeScript string. */
export function quoted(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** Removes `name` from `modules`, with its line when it stands on its own lines. */
export function removeConfigModule(text: string, name: string): string {
  const { entry } = modulesEntry(text);
  if (!entry) return text;
  const open = text.indexOf('{', entry.valueStart);
  const target = entries(text, open).entries.find((e) => e.key === name);
  if (!target) return text;
  let end = target.end;
  const after = /^\s*,/.exec(text.slice(end));
  if (after) end += after[0].length;
  let start = target.start;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (/^[ \t]*$/.test(text.slice(lineStart, start))) {
    const lineEnd = text.indexOf('\n', end);
    if (lineEnd !== -1 && /^[ \t]*$/.test(text.slice(end, lineEnd))) {
      start = lineStart;
      end = lineEnd + 1;
    }
  }
  return text.slice(0, start) + text.slice(end);
}

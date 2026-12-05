// Reads literal values of `launchwright.config.ts` as text, with no code run: `lw check`, tab
// completion and the completion cache read config keys this way. It imports no framework package,
// so a tab press stays small.
import { entries, type Entry, hasRootObject, rootObject, skipToken } from './config-edit.mts';
import { CliError } from './registry.mts';

/** Parses the literal at `start`. Throws CliError at the first part that is not a literal. */
export class LiteralReader {
  constructor(
    private readonly text: string,
    private i: number,
    private readonly what: string,
  ) {}

  value(): unknown {
    this.space();
    const c = this.text[this.i];
    if (c === '{') return this.object();
    if (c === '[') return this.list();
    if (c === "'" || c === '"' || c === '`') return this.string();
    const word = /^(?:true|false|null|-?\d+(?:\.\d+)?)/.exec(this.text.slice(this.i))?.[0];
    if (word === undefined) throw new CliError(`launchwright.config.ts: ${this.what} must be a literal (strings, numbers, lists and objects); lw reads it without running code`);
    this.i += word.length;
    return word === 'true' ? true : word === 'false' ? false : word === 'null' ? null : Number(word);
  }

  private space(): void {
    for (;;) {
      const skipped = skipToken(this.text, this.i);
      const c = this.text[this.i];
      if (skipped !== this.i && c === '/') this.i = skipped;
      else if (c !== undefined && /\s/.test(c)) this.i += 1;
      else return;
    }
  }

  private string(): string {
    const end = skipToken(this.text, this.i);
    const body = this.text.slice(this.i + 1, end - 1);
    if (this.text[this.i] === '`' && body.includes('${')) throw new CliError(`launchwright.config.ts: ${this.what} holds a template with \${}; use a plain string`);
    this.i = end;
    return body.replace(/\\(.)/g, '$1');
  }

  private list(): unknown[] {
    const out: unknown[] = [];
    this.i += 1;
    for (;;) {
      this.space();
      if (this.text[this.i] === ']') break;
      out.push(this.value());
      this.space();
      if (this.text[this.i] === ',') this.i += 1;
    }
    this.i += 1;
    return out;
  }

  private object(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.i += 1;
    for (;;) {
      this.space();
      if (this.text[this.i] === '}') break;
      const key = /^(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$-]*))\s*:/.exec(this.text.slice(this.i));
      if (key === null) throw new CliError(`launchwright.config.ts: ${this.what} must be a literal object with plain keys`);
      this.i += key[0].length;
      out[key[1] ?? key[2] ?? key[3] ?? ''] = this.value();
      this.space();
      if (this.text[this.i] === ',') this.i += 1;
    }
    this.i += 1;
    return out;
  }
}

export function rootEntry(text: string, key: string): Entry | undefined {
  return entries(text, rootObject(text)).entries.find((e) => e.key === key);
}

/** The literal value of the top-level key `key` (`apps`, `contract`), or undefined when it is absent. */
export function configLiteral(text: string, key: string): unknown {
  const entry = rootEntry(text, key);
  return entry === undefined ? undefined : new LiteralReader(text, entry.valueStart, key).value();
}

/** The `{` of an entry value, or undefined when the value is not an object literal. */
function objectOf(text: string, entry: Entry | undefined): number | undefined {
  if (entry === undefined) return undefined;
  const open = entry.valueStart + (/^\s*/.exec(text.slice(entry.valueStart))?.[0].length ?? 0);
  return text[open] === '{' ? open : undefined;
}

/**
 * The literal of key `key` of module `name`: in the top-level section `<name>`, else in
 * `modules.<name>`. It reads that one entry, so the other keys of the section may hold code.
 * Undefined when no object literal of the module sets the key.
 */
export function moduleKeyLiteral(text: string, name: string, key: string): unknown {
  if (!hasRootObject(text)) return undefined;
  const modules = objectOf(text, rootEntry(text, 'modules'));
  const inModules = modules === undefined ? undefined : entries(text, modules).entries.find((e) => e.key === name);
  for (const section of [objectOf(text, rootEntry(text, name)), objectOf(text, inModules)]) {
    const entry = section === undefined ? undefined : entries(text, section).entries.find((e) => e.key === key);
    if (entry !== undefined) return new LiteralReader(text, entry.valueStart, `${name}.${key}`).value();
  }
  return undefined;
}

/**
 * The path of the first `node` app of section `apps` of the config text (default `apps/api`). A
 * config that exports a variable, not an object literal, also gives the default.
 */
export function nodeAppPath(text: string): string {
  if (!hasRootObject(text)) return 'apps/api';
  const apps = configLiteral(text, 'apps');
  if (typeof apps !== 'object' || apps === null) return 'apps/api';
  const [name, app] = Object.entries(apps as Record<string, Record<string, unknown>>).find(([, a]) => a.runtime === 'node') ?? ['api', {}];
  return typeof app.path === 'string' ? app.path : `apps/${name}`;
}

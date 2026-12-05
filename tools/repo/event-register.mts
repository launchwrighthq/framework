// Each event name that module or CLI source defines or writes to the outbox is listed in the register
// contracts/events/<module>.json of the module that owns the name. A name is `<module>.<event>` in
// snake case. A TS event constant is camelCase and equals the `title` of its register entry. A
// Python event constant is UPPER_SNAKE. A register entry that no source emits is stale.
//   node --import tsx tools/repo/event-register.mts      check the tree
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { sourceFiles } from './function-length.mts';

/** The register folder, relative to the root, with `/` separators. */
export const REGISTERS = 'contracts/events';

/** The bus events of the queue module. The outbox carries them although they have a second dot. */
const BUS_NAMES = new Set(['queue.effect.escalated']);
const NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const TS_CONSTANT = /^[a-z][a-zA-Z0-9]*$/;
const PY_CONSTANT = /^[A-Z][A-Z0-9_]*$/;
const ID_BASE = 'https://launchwright.dev/contracts/events/';

const TS_DEFINE = /(?:\bconst\s+(\w+)\s*(?::[^=]+)?=\s*)?\bdefineEvent\s*(?:<[^()]*?>)?\(\s*(?:(['"])([^'"]+)\2|([A-Za-z_]\w*))\s*\)/g;
const TS_WRITE = /\b(?:writeOutbox|writeQueueEvent|outbox\.write)\s*\(\s*[\w.]+\s*,\s*\{[^}]*?\bname\s*:\s*(?:(['"])([^'"]+)\1|([A-Za-z_]\w*)(?![\w.]))/g;
const PY_DEFINE = /(?:^(\w+)\s*(?::[^=\n]+)?=\s*)?\bdefine_event\(\s*(?:(['"])([^'"]+)\2|([A-Za-z_]\w*))\s*\)/gm;
const PY_WRITE = /\bOutboxEvent\(\s*(?:name\s*=\s*)?(?:(['"])([^'"]+)\1)/g;

export interface EmittedEvent {
  /** The path relative to the root, with `/` separators. */
  file: string;
  line: number;
  name: string;
  /** The constant that holds the definition, when the definition is assigned to one. */
  constant?: string;
}

export interface RegisterEntry {
  /** The register file, relative to the root. */
  file: string;
  /** The `title` of the entry: the TS constant of the event. */
  constant?: string;
}

const lineOf = (text: string, index: number): number => text.slice(0, index).split('\n').length;

/** The string value of `const <id> = '...'` (TS) or `<id> = "..."` (Python) in the same file. */
function constantValue(text: string, id: string, py: boolean): string | undefined {
  const pattern = py ? new RegExp(`^${id}\\s*(?::[^=\\n]+)?=\\s*(['"])([^'"]+)\\1`, 'm') : new RegExp(`\\bconst\\s+${id}\\s*(?::[^=]+)?=\\s*(['"])([^'"]+)\\1`);
  return pattern.exec(text)?.[2];
}

/** The events that one source file defines or writes to the outbox. A name the file cannot resolve is skipped. */
export function fileEvents(file: string, text: string): EmittedEvent[] {
  const py = file.endsWith('.py');
  const out: EmittedEvent[] = [];
  for (const m of text.matchAll(py ? PY_DEFINE : TS_DEFINE)) {
    const name = m[3] ?? (m[4] === undefined ? undefined : constantValue(text, m[4], py));
    if (name !== undefined) out.push({ file, line: lineOf(text, m.index + m[0].indexOf(py ? 'define_event' : 'defineEvent')), name, ...(m[1] ? { constant: m[1] } : {}) });
  }
  for (const m of text.matchAll(py ? PY_WRITE : TS_WRITE)) {
    const name = m[2] ?? (m[3] === undefined ? undefined : constantValue(text, m[3], py));
    if (name !== undefined) out.push({ file, line: lineOf(text, m.index), name });
  }
  return out;
}

/** Every event that module and CLI source under `root` defines or writes. */
export function emittedEvents(root: string): EmittedEvent[] {
  const { ts, py } = sourceFiles(root);
  return [...ts, ...py].flatMap((file) => fileEvents(file, readFileSync(join(root, file), 'utf8')));
}

/** The name prefix that a file may emit: its module folder with `-` read as `_`, or `cli`. */
function ownerOf(file: string): string {
  const [top, module] = file.split('/');
  return (top === 'modules' ? (module ?? '') : (top ?? '')).replaceAll('-', '_');
}

function readJson(root: string, file: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8')) as Record<string, unknown>;
  } catch (err) {
    throw new LaunchwrightError('repo.event_register', `${file} is not valid JSON: ${messageOf(err)}`, { cause: err, context: { file } });
  }
}

/** The findings of one register file, and its entries by event name. */
function readRegister(root: string, file: string, entries: Map<string, RegisterEntry>): string[] {
  const findings: string[] = [];
  const schema = readJson(root, file);
  const base = file.split('/').pop() ?? file;
  const module = base.replace(/\.json$/, '');
  if (schema.$id !== `${ID_BASE}${base}`) findings.push(`${file}: $id is not ${ID_BASE}${base}`);
  const defs = (schema.$defs ?? {}) as Record<string, { title?: unknown }>;
  const listed = ((schema.properties as { name?: { enum?: unknown } } | undefined)?.name?.enum ?? []) as unknown[];
  const keys = Object.keys(defs);
  if (JSON.stringify([...listed].sort()) !== JSON.stringify([...keys].sort())) findings.push(`${file}: properties.name.enum and the keys of $defs differ`);
  for (const name of keys) {
    const title = defs[name]?.title;
    if (!name.startsWith(`${module}.`)) findings.push(`${file}: "${name}" does not start with "${module}."`);
    if (!NAME.test(name) && !BUS_NAMES.has(name)) findings.push(`${file}: "${name}" is not <module>.<event> in snake case`);
    if (typeof title !== 'string' || !TS_CONSTANT.test(title)) findings.push(`${file}: "${name}" needs a title that is its camelCase TS constant`);
    if (entries.has(name)) findings.push(`${file}: "${name}" is also in ${entries.get(name)?.file}`);
    entries.set(name, { file, ...(typeof title === 'string' ? { constant: title } : {}) });
  }
  return findings;
}

/** Every register entry under `root`, and the findings of the register files. */
export function registers(root: string): { entries: Map<string, RegisterEntry>; findings: string[] } {
  const dir = join(root, REGISTERS);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.schema.json')).sort() : [];
  const entries = new Map<string, RegisterEntry>();
  const findings = files.flatMap((f) => readRegister(root, `${REGISTERS}/${f}`, entries));
  return { entries, findings };
}

/** The findings of one emitted event against the register. */
function eventFindings(e: EmittedEvent, entries: Map<string, RegisterEntry>): string[] {
  const at = `${e.file}:${e.line}`;
  const findings: string[] = [];
  const entry = entries.get(e.name);
  if (entry === undefined) findings.push(`${at} "${e.name}": not in ${REGISTERS}/${e.name.split('.')[0]}.json; add it with its payload schema`);
  if (e.name.split('.')[0] !== ownerOf(e.file)) findings.push(`${at} "${e.name}": a module emits only names that start with "${ownerOf(e.file)}."`);
  if (e.constant !== undefined && e.file.endsWith('.py') && !PY_CONSTANT.test(e.constant)) findings.push(`${at} ${e.constant}: a Python event constant is UPPER_SNAKE`);
  if (e.constant !== undefined && !e.file.endsWith('.py')) {
    if (!TS_CONSTANT.test(e.constant)) findings.push(`${at} ${e.constant}: a TS event constant is camelCase`);
    else if (entry?.constant !== undefined && entry.constant !== e.constant) findings.push(`${at} ${e.constant}: the register title of "${e.name}" is ${entry.constant}`);
  }
  return findings;
}

/** Every finding of the tree under `root`. An empty list means the register holds. */
export function checkEvents(root: string): string[] {
  const { entries, findings } = registers(root);
  const events = emittedEvents(root);
  const emitted = new Set(events.map((e) => e.name));
  const stale = [...entries].filter(([name]) => !emitted.has(name)).map(([name, entry]) => `${entry.file}: "${name}" is emitted by no source; delete the entry`);
  return [...findings, ...events.flatMap((e) => eventFindings(e, entries)), ...stale];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const findings = checkEvents(root);
  for (const f of findings) console.error(f);
  if (findings.length > 0) process.exit(1);
  console.log(`event-register: every emitted event is in ${REGISTERS}`);
}

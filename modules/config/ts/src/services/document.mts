// The config document (`contracts/config.json`, format `contracts/config.schema.json`): the
// export of the TS registry, merged with the keys that Python code declares.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ConfigRegistry, KeyScope } from './registry.mts';

/** One key or key family of a config document. */
export interface ConfigDocumentEntry {
  /** A plain key, or a family pattern with `{name}` segments. */
  key: string;
  module: string;
  scope: KeyScope;
  /** The scopes besides `global` and `machine`. Present only when the key takes `environment` or a custom scope. */
  scopes?: string[];
  schema: Record<string, unknown>;
  default?: unknown;
  summary: string;
  restart?: boolean;
  /** The allowed values of some parts of a family, from `config_key(parts=...)` in Python. */
  parts?: Record<string, string[]>;
  /** The default of some member keys of a family, by member key. */
  defaults?: Record<string, unknown>;
  /** A read of a number key takes the least (`min`) or the greatest (`max`) value of the rows that apply. */
  merge?: 'min' | 'max';
}

/** The document format of `contracts/config.schema.json`. */
export interface ConfigDocument {
  version: 1;
  entries: ConfigDocumentEntry[];
}

/** Where `lw config export` writes the document and the provider reads it, relative to the project root. */
export const DEFAULT_DOCUMENT_PATH = 'contracts/config.json';

/** True for an object with `version: 1` and an `entries` array. The entries are not checked. */
export function isConfigDocument(value: unknown): value is ConfigDocument {
  const doc = value as { version?: unknown; entries?: unknown } | null;
  return typeof doc === 'object' && doc !== null && doc.version === 1 && Array.isArray(doc.entries);
}

const byKey = (a: ConfigDocumentEntry, b: ConfigDocumentEntry): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * The registry as a `contracts/config.schema.json` document, sorted by key. Secret keys are left
 * out: no one can edit them at run time, and the document never holds a secret default.
 */
export function exportConfigDocument(registry: ConfigRegistry): ConfigDocument {
  const entries: ConfigDocumentEntry[] = [];
  for (const entry of registry.entries.values()) {
    if (entry.secret) continue;
    const listed = entry.scopes.some((s) => s !== 'tenant');
    entries.push({
      key: entry.key,
      module: entry.module,
      scope: entry.scope,
      ...(listed ? { scopes: [...entry.scopes] } : {}),
      schema: entry.jsonSchema,
      ...(entry.defaultInput === undefined ? {} : { default: entry.defaultInput }),
      summary: entry.summary,
      ...(entry.bootOnly ? { restart: true } : {}),
      ...(entry.defaultsInput === undefined ? {} : { defaults: { ...entry.defaultsInput } }),
      ...(entry.merge === undefined ? {} : { merge: entry.merge }),
    });
  }
  return { version: 1, entries };
}

/** Joins documents into one, sorted by key. A key in two documents throws `config.registry.duplicate`. */
export function mergeConfigDocuments(...documents: ConfigDocument[]): ConfigDocument {
  const seen = new Set<string>();
  const entries: ConfigDocumentEntry[] = [];
  for (const doc of documents) {
    for (const entry of doc.entries) {
      if (seen.has(entry.key)) {
        throw new LaunchwrightError('config.registry.duplicate', `Config key "${entry.key}" is declared in TS and in Python, or twice in Python.`, {
          context: { key: entry.key },
        });
      }
      seen.add(entry.key);
      entries.push(entry);
    }
  }
  return { version: 1, entries: entries.sort(byKey) };
}

/** The text of a document file: JSON with two spaces and a final newline. */
export function configDocumentText(doc: ConfigDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * How the text of a document file differs from `expected`, or undefined when it is the text that
 * `configDocumentText(expected)` gives. `text` undefined means that the file does not exist.
 */
export function configDocumentDrift(expected: ConfigDocument, text: string | undefined): string | undefined {
  if (text === undefined) return 'does not exist';
  if (text === configDocumentText(expected)) return undefined;
  let found: unknown;
  try {
    found = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return 'is not JSON';
  }
  if (!isConfigDocument(found)) return 'is not a config document of version 1';
  const want = new Map(expected.entries.map((entry) => [entry.key, JSON.stringify(entry)]));
  const have = new Map(found.entries.map((entry) => [entry.key, JSON.stringify(entry)]));
  const missing = [...want.keys()].filter((key) => !have.has(key));
  const extra = [...have.keys()].filter((key) => !want.has(key));
  const changed = [...want].filter(([key, json]) => have.has(key) && have.get(key) !== json).map(([key]) => key);
  const parts = [
    ...(missing.length > 0 ? [`misses ${missing.join(', ')}`] : []),
    ...(extra.length > 0 ? [`has the extra keys ${extra.join(', ')}`] : []),
    ...(changed.length > 0 ? [`differs at ${changed.join(', ')}`] : []),
  ];
  return parts.length > 0 ? parts.join('; ') : 'differs in format or key order';
}

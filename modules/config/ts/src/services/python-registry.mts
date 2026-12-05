// The Python keys of the config document as registry entries. The provider and
// `lw config` join them with the TS registry. ajv checks a value against the JSON Schema of its
// entry with draft 2020-12, the draft of the Python reader.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import type { ConfigSectionConfig } from '../config.mts';
import { type ConfigDocument, type ConfigDocumentEntry, isConfigDocument } from './document.mts';
import { familyPartsOf, isFamilyKey } from './families.mts';
import { checkKey, type ConfigEntry, type ConfigRegistry, entriesRegistry, memberDefaults, mergeConfigRegistries, mergeOf } from './registry.mts';
import { keyScopeProblem } from './scopes.mts';

/** The value check of an entry: each ajv error becomes one zod issue with its path. */
function valueSchema(validate: ValidateFunction): z.ZodType {
  return z.unknown().superRefine((value, ctx) => {
    if (validate(value)) return;
    for (const error of validate.errors ?? []) {
      ctx.addIssue({ code: 'custom', path: error.instancePath.split('/').slice(1), message: error.message ?? 'is invalid' });
    }
  });
}

function registryError(code: string, message: string, key: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError(code, message, { context: { key }, ...(cause === undefined ? {} : { cause }) });
}

function scopesOf(row: ConfigDocumentEntry): string[] {
  if (row.scope !== 'global' && row.scope !== 'tenant') {
    throw registryError('config.registry.scope', `Config key "${row.key}" has scope "${String(row.scope)}". Use "global" or "tenant".`, row.key);
  }
  const names = new Set([...(row.scope === 'tenant' ? ['tenant'] : []), ...(row.scopes ?? [])]);
  for (const name of names) {
    const problem = keyScopeProblem(name);
    if (problem !== undefined) throw registryError('config.registry.scope', `Config key "${row.key}" has the scope ${problem}.`, row.key);
  }
  return [...names].sort();
}

function compile(ajv: Ajv2020, row: ConfigDocumentEntry): ValidateFunction {
  try {
    return ajv.compile(row.schema);
  } catch (cause) {
    throw registryError('config.registry.type', `Config key "${row.key}" has a JSON Schema that ajv cannot compile.`, row.key, cause);
  }
}

function entryOf(ajv: Ajv2020, row: ConfigDocumentEntry): ConfigEntry {
  checkKey(row.key);
  const scopes = scopesOf(row);
  if (typeof row.summary !== 'string' || row.summary.trim() === '' || /[\r\n]/.test(row.summary)) {
    throw registryError('config.registry.summary', `Config key "${row.key}" needs a one-line summary.`, row.key);
  }
  if (!Object.hasOwn(row, 'default')) throw registryError('config.registry.default', `Config key "${row.key}" has no default in the config document.`, row.key);
  const validate = compile(ajv, row);
  if (!validate(row.default)) {
    throw registryError('config.registry.default', `The default of config key "${row.key}" fails its own schema: ${ajv.errorsText(validate.errors)}`, row.key);
  }
  const schema = valueSchema(validate);
  const parts = row.parts === undefined ? undefined : familyPartsOf(row.key, row.parts);
  const defaults = memberDefaults(row.key, schema, row.defaults, parts);
  const merge = mergeOf(row.key, row.schema, row.merge);
  return {
    key: row.key,
    module: row.key.slice(0, row.key.indexOf('.')),
    schema,
    jsonSchema: row.schema,
    ...(defaults === undefined ? {} : { defaults, defaultsInput: defaults }),
    ...(merge === undefined ? {} : { merge }),
    default: row.default,
    defaultInput: row.default,
    summary: row.summary.trim(),
    scope: scopes.includes('tenant') ? 'tenant' : 'global',
    scopes,
    family: isFamilyKey(row.key),
    secret: false,
    bootOnly: row.restart === true,
    flag: false,
    public: false,
    python: true,
    ...(parts === undefined ? {} : { parts }),
  };
}

/**
 * The registry of the Python entries of `doc`. The TS export writes every key of `ts` except the
 * secret ones, so the other entries of the document come from Python. Throws `config.registry.*`
 * for an entry that does not compile or whose default fails its schema.
 */
export function pythonConfigRegistry(ts: ConfigRegistry, doc: ConfigDocument): ConfigRegistry {
  const exported = new Set([...ts.entries.values()].filter((entry) => !entry.secret).map((entry) => entry.key));
  const ajv = new Ajv2020({ strict: false, validateFormats: false, addUsedSchema: false, logger: false });
  return entriesRegistry(doc.entries.filter((row) => !exported.has(row.key)).map((row) => entryOf(ajv, row)));
}

/** The config document in `file`, or undefined when the file does not exist. Throws `config.document.*`. */
export function readConfigDocument(file: string): ConfigDocument | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new LaunchwrightError('config.document.read', `Cannot read the config document ${file}.`, { cause, context: { key: 'config.document', path: file } });
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('config.document.invalid', `The config document ${file} is not JSON. Run lw config export.`, { cause, context: { key: 'config.document', path: file } });
  }
  if (!isConfigDocument(doc)) {
    throw new LaunchwrightError('config.document.invalid', `The config document ${file} is not a config document of version 1. Run lw config export.`, {
      context: { key: 'config.document', path: file },
    });
  }
  return doc;
}

export interface PythonKeysRegistryOptions {
  /** The project root. `section.document` is relative to it. */
  root: string;
  section: Pick<ConfigSectionConfig, 'pythonKeys' | 'document'>;
}

/**
 * The TS registry joined with the Python keys of the config document. Without `pythonKeys`, or
 * without the document file, it returns `ts`. A key that TS and Python both declare throws
 * `config.key.duplicate`.
 */
export function withPythonKeys(ts: ConfigRegistry, opts: PythonKeysRegistryOptions): ConfigRegistry {
  if (opts.section.pythonKeys.length === 0) return ts;
  const doc = readConfigDocument(resolve(opts.root, opts.section.document));
  return doc === undefined ? ts : mergeConfigRegistries(ts, pythonConfigRegistry(ts, doc));
}

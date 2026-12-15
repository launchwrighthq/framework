// The env.toml registry. contracts/env.schema.json fixes the format. The Python side
// (launchwright.env.services.registry) has the same rules and the same problem messages.
// A problem message names a file, a key, a field and a type. It never holds a value.
import { readFile } from 'node:fs/promises';
import { LaunchwrightError, STAMP_VARS } from '@launchwrighthq/kernel';
import { parse, TomlError } from 'smol-toml';
import { titleProblem } from './layout.mts';

export type EnvKeyType = 'string' | 'int' | 'bool' | 'url' | 'enum' | 'json' | 'float' | 'decimal' | 'path';

/**
 * Who reads a key: the apps (`app`), the deploy run and CI (`operator`), both of them (`both`), or
 * the commands of a workstation and CI only (`tool`). No app slice and no deploy holds a `tool` key.
 */
export type EnvKeyScope = 'app' | 'operator' | 'both' | 'tool';

export interface EnvKey {
  name: string;
  type: EnvKeyType;
  secret: boolean;
  required: boolean;
  default?: string;
  /** A value that the templates show when the key has no default. The loader and the release env never read it. */
  example?: string;
  enum?: string[] | undefined;
  /** The apps and app processes (`<app>.<process>`) that get the key besides the apps whose modules declare it. */
  apps?: string[];
  summary: string;
  block: string;
  /** Absent means `app`. */
  scope?: EnvKeyScope;
  /** True when a launcher sets the key. No template and no env file holds it. */
  launcher?: boolean;
  /** The environments that hold the key. Absent means every environment. */
  environments?: string[];
  /** The family that this key is a member of, for example `BOT_TOKEN_<SLUG>`. */
  family?: string;
}

/**
 * A key family: one declaration for keys whose name holds a variable part, such as
 * `BOT_TOKEN_<SLUG>` for one bot token per tenant. `members` lists the known variable parts.
 */
export interface EnvFamily extends Omit<EnvKey, 'family'> {
  members: string[];
}

export interface EnvRegistry {
  /** The declared keys, then the known family members, each family in the place of its block. */
  keys: EnvKey[];
  environments: Record<string, Record<string, string>>;
  families?: EnvFamily[];
}

/**
 * One or more problems in the env.toml files, code `env.registry.invalid`. `problems` (also in
 * `context.problems`) holds one line per problem.
 */
export class EnvRegistryError extends LaunchwrightError {
  constructor(
    readonly problems: string[],
    options?: { cause?: unknown },
  ) {
    super('env.registry.invalid', `env.toml: ${problems.length === 1 ? 'one problem' : `${problems.length} problems`}\n${problems.join('\n')}`, {
      ...(options && 'cause' in options ? { cause: options.cause } : {}),
      context: { problems },
    });
  }
}

const TYPES: readonly EnvKeyType[] = ['string', 'int', 'bool', 'url', 'enum', 'json', 'float', 'decimal', 'path'];
const SCOPES: readonly EnvKeyScope[] = ['app', 'operator', 'both', 'tool'];
const KEY_NAME = /^[A-Z][A-Z0-9_]*$/;
/** The stamp variables of the kernel. CI sets them, so no env.toml declares them and no env file holds them. */
export const BUILD_KEYS: readonly string[] = Object.values(STAMP_VARS);
/** A family name: UPPER_SNAKE_CASE with one `<PART>` placeholder, for example `LLM_<NAME>_API_KEY`. */
const FAMILY_NAME = /^([A-Z][A-Z0-9_]*)?<[A-Z]+>([A-Z0-9_]*)$/;
/** A family member part: what replaces the placeholder. */
const MEMBER = /^[A-Z0-9][A-Z0-9_]*$/;
const NAME = /^[a-z][a-z0-9_-]*$/;
/** An entry of an `apps` list: an app, or one process of it as `<app>.<process>`. */
export const APP_TARGET = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)?$/;
const INT = /^-?[0-9]+$/;
/** A `decimal` value has no exponent. A `float` value may add one. */
const DECIMAL = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/;
const FLOAT = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const URL_VALUE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\x00-\x20\x7f]+$/;
const FIELDS = ['type', 'secret', 'required', 'default', 'example', 'enum', 'apps', 'summary', 'block', 'scope', 'launcher', 'environments'] as const;
const FAMILY_FIELDS = [...FIELDS, 'members'] as const;
const REQUIRED_FIELDS = ['type', 'secret', 'summary', 'block'] as const;
const TABLES = ['keys', 'families', 'environments'];

type Field = (typeof FAMILY_FIELDS)[number];
type KeyFields = { [F in (typeof FIELDS)[number]]?: EnvKey[F] } & { members?: string[] };

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
const isOneLine = (value: unknown): value is string => typeof value === 'string' && !/[\n\r]/.test(value);
const isStringList = (value: unknown, item: (entry: unknown) => boolean): value is string[] => Array.isArray(value) && value.every(item);

/** Why a field value has the wrong shape, or undefined when it is right. */
function fieldProblem(field: Field, value: unknown): string | undefined {
  switch (field) {
    case 'type':
      return TYPES.includes(value as EnvKeyType) ? undefined : `must be one of ${TYPES.join(', ')}`;
    case 'secret':
    case 'required':
    case 'launcher':
      return typeof value === 'boolean' ? undefined : 'must be a boolean';
    case 'default':
    case 'example':
      return isOneLine(value) ? undefined : 'must be one line of text';
    case 'enum':
      return isStringList(value, isOneLine) ? undefined : 'must be a list of one-line strings';
    case 'apps':
      return isStringList(value, (entry) => typeof entry === 'string' && APP_TARGET.test(entry)) ? undefined : 'must be a list of app names';
    case 'summary':
      return isOneLine(value) && value !== '' ? undefined : 'must be one line of text';
    case 'block':
      return typeof value === 'string' ? titleProblem(`# ${value}`) : 'must be a string';
    case 'scope':
      return SCOPES.includes(value as EnvKeyScope) ? undefined : `must be one of ${SCOPES.join(', ')}`;
    case 'members':
      return isStringList(value, (entry) => typeof entry === 'string' && MEMBER.test(entry)) ? undefined : 'must be a list of UPPER_SNAKE_CASE parts';
    case 'environments':
      return isStringList(value, (entry) => typeof entry === 'string' && NAME.test(entry)) && value.length > 0 ? undefined : 'must be a non-empty list of environment names';
  }
}

/** True when a non-empty value parses as the type. An empty value always matches. */
export function matchesType(key: Pick<EnvKey, 'type' | 'enum'>, value: string): boolean {
  if (value === '') return true;
  switch (key.type) {
    case 'string':
    case 'path':
      return true;
    case 'int':
      return INT.test(value);
    case 'float':
      return FLOAT.test(value);
    case 'decimal':
      return DECIMAL.test(value);
    case 'bool':
      return value === 'true' || value === 'false';
    case 'url':
      return URL_VALUE.test(value);
    case 'enum':
      return (key.enum ?? []).includes(value);
    case 'json':
      try {
        JSON.parse(value);
        return true;
      } catch (error) {
        if (error instanceof SyntaxError) return false;
        throw error;
      }
  }
}

/** The scope of a key: its `scope` field, else `app`. */
export function scopeOf(key: Pick<EnvKey, 'scope'>): EnvKeyScope {
  return key.scope ?? 'app';
}

/** True when environment `env` holds the key: its `environments` list names `env`, or the key has no list. */
export function keyInEnvironment(key: { environments?: string[] | undefined }, env: string): boolean {
  return key.environments === undefined || key.environments.includes(env);
}

/** The member part of `key` in family `family`, or undefined when the key is not a member. */
export function familyMember(family: string, key: string): string | undefined {
  const m = FAMILY_NAME.exec(family);
  if (!m) return undefined;
  const prefix = m[1] ?? '';
  const suffix = m[2] ?? '';
  if (!key.startsWith(prefix) || !key.endsWith(suffix) || key.length <= prefix.length + suffix.length) return undefined;
  const part = key.slice(prefix.length, key.length - suffix.length);
  return MEMBER.test(part) ? part : undefined;
}

/** The key name of member `part` of `family`. */
export function familyKey(family: string, part: string): string {
  return family.replace(/<[A-Z]+>/, part);
}

/**
 * The declaration of `name`: a registry key, or a member of a family (also one that the registry
 * does not list yet). Undefined when no env.toml declares it.
 */
export function declaredKey(reg: EnvRegistry, name: string): EnvKey | undefined {
  const key = reg.keys.find((k) => k.name === name);
  if (key) return key;
  const family = (reg.families ?? []).find((f) => familyMember(f.name, name) !== undefined);
  return family === undefined ? undefined : memberKey(family, name);
}

function memberKey(family: Omit<EnvFamily, 'members'> & { members?: string[] }, name: string): EnvKey {
  const key: EnvKey = { name, type: family.type, secret: family.secret, required: family.required, summary: family.summary, block: family.block, family: family.name };
  if (family.default !== undefined) key.default = family.default;
  if (family.example !== undefined) key.example = family.example;
  if (family.enum !== undefined) key.enum = [...family.enum];
  if (family.apps !== undefined) key.apps = [...family.apps];
  if (family.scope !== undefined) key.scope = family.scope;
  if (family.launcher !== undefined) key.launcher = family.launcher;
  if (family.environments !== undefined) key.environments = [...family.environments];
  return key;
}

interface Declared {
  path: string;
  fields: KeyFields;
}

interface Value {
  path: string;
  value: unknown;
}

interface Collected {
  keys: Map<string, Declared>;
  families: Map<string, Declared>;
  environments: Map<string, Map<string, Value>>;
}

/** Adds the entries of one `keys` or `families` table to `into`. */
function addEntries(path: string, kind: 'key' | 'family', table: unknown, into: Map<string, Declared>, problems: string[]): void {
  const label = kind === 'key' ? 'keys' : 'families';
  if (!isTable(table)) {
    problems.push(`${path}: '${label}' must be a table`);
    return;
  }
  const fields: readonly Field[] = kind === 'key' ? FIELDS : FAMILY_FIELDS;
  for (const [name, entry] of Object.entries(table)) {
    if (kind === 'key' && !KEY_NAME.test(name)) {
      problems.push(`${path}: key name '${name}' is not UPPER_SNAKE_CASE`);
      continue;
    }
    if (kind === 'key' && BUILD_KEYS.includes(name)) {
      problems.push(`${path}: key ${name} is a build key; the build sets it, no env file`);
      continue;
    }
    if (kind === 'family' && !FAMILY_NAME.test(name)) {
      problems.push(`${path}: family name '${name}' is not UPPER_SNAKE_CASE with one <PART>`);
      continue;
    }
    if (!isTable(entry)) {
      problems.push(`${path}: ${kind} ${name} must be a table`);
      continue;
    }
    for (const field of Object.keys(entry)) {
      if (!(fields as readonly string[]).includes(field)) problems.push(`${path}: ${kind} ${name}: unknown field '${field}'`);
    }
    const declared = into.get(name) ?? { path, fields: {} };
    for (const field of fields) {
      if (!(field in entry)) continue;
      const problem = fieldProblem(field, entry[field]);
      if (problem === undefined) (declared.fields as Record<string, unknown>)[field] = entry[field];
      else problems.push(`${path}: ${kind} ${name}: field '${field}'${field === 'block' && typeof entry[field] === 'string' ? ':' : ''} ${problem}`);
    }
    into.set(name, declared);
  }
}

/** Reads one file and adds its keys, families and values. Shape problems go to `problems`. */
function addFile(path: string, document: Record<string, unknown>, into: Collected, problems: string[]): void {
  for (const table of Object.keys(document)) {
    if (!TABLES.includes(table)) problems.push(`${path}: unknown top-level table '${table}'`);
  }
  addEntries(path, 'key', document.keys ?? {}, into.keys, problems);
  addEntries(path, 'family', document.families ?? {}, into.families, problems);
  const environmentTables = document.environments ?? {};
  if (!isTable(environmentTables)) problems.push(`${path}: 'environments' must be a table`);
  else {
    for (const [environment, values] of Object.entries(environmentTables)) {
      if (!NAME.test(environment)) {
        problems.push(`${path}: environment name '${environment}' must match [a-z][a-z0-9_-]*`);
        continue;
      }
      if (!isTable(values)) {
        problems.push(`${path}: environment '${environment}' must be a table of KEY = "value"`);
        continue;
      }
      const merged = into.environments.get(environment) ?? new Map<string, Value>();
      for (const [key, value] of Object.entries(values)) merged.set(key, { path, value });
      into.environments.set(environment, merged);
    }
  }
}

/** Checks the merged fields of one key or family. Returns the key fields, or undefined when a required field is missing. */
function finishEntry(kind: 'key' | 'family', name: string, { path, fields }: Declared, problems: string[]): Omit<EnvKey, 'name'> | undefined {
  const missing = REQUIRED_FIELDS.filter((field) => fields[field] === undefined);
  for (const field of missing) problems.push(`${path}: ${kind} ${name}: missing field '${field}'`);
  if (fields.type === 'enum' && (fields.enum === undefined || fields.enum.length === 0)) {
    problems.push(`${path}: ${kind} ${name}: type 'enum' needs a non-empty 'enum' list`);
  } else if (fields.type !== undefined && fields.type !== 'enum' && fields.enum !== undefined) {
    problems.push(`${path}: ${kind} ${name}: field 'enum' is set but the type is '${fields.type}'`);
  } else if (fields.type !== undefined) {
    for (const field of ['default', 'example'] as const) {
      const value = fields[field];
      if (value !== undefined && !matchesType({ type: fields.type, enum: fields.enum }, value)) problems.push(`${path}: ${kind} ${name}: ${field} does not match type '${fields.type}'`);
    }
  }
  if (fields.required === true && fields.launcher === true) {
    problems.push(`${path}: ${kind} ${name}: 'required' and 'launcher' cannot both be true: no env file holds a launcher key`);
  }
  if (missing.length > 0) return undefined;
  const key: Omit<EnvKey, 'name'> = { type: fields.type!, secret: fields.secret!, required: fields.required ?? false, summary: fields.summary!, block: fields.block! };
  if (fields.default !== undefined) key.default = fields.default;
  if (fields.example !== undefined) key.example = fields.example;
  if (fields.enum !== undefined) key.enum = [...fields.enum];
  if (fields.apps !== undefined) key.apps = [...fields.apps];
  if (fields.scope !== undefined) key.scope = fields.scope;
  if (fields.launcher !== undefined) key.launcher = fields.launcher;
  if (fields.environments !== undefined) key.environments = [...fields.environments];
  return key;
}

/**
 * Puts the known members of each family into the key list: after the last key of the family's
 * block, or at the end when no key has that block. Members are sorted by name. A declared key of
 * the same name wins over a member.
 */
function expandFamilies(keys: EnvKey[], families: EnvFamily[], environments: Record<string, Record<string, string>>): EnvKey[] {
  const out = [...keys];
  const taken = new Set(keys.map((k) => k.name));
  for (const family of families) {
    const names = new Set(family.members.map((part) => familyKey(family.name, part)));
    for (const values of Object.values(environments)) for (const name of Object.keys(values)) if (familyMember(family.name, name) !== undefined) names.add(name);
    const members = [...names].filter((n) => !taken.has(n)).sort().map((n) => memberKey(family, n));
    for (const m of members) taken.add(m.name);
    let at = -1;
    out.forEach((k, i) => {
      if (k.block === family.block) at = i;
    });
    if (at === -1) out.push(...members);
    else out.splice(at + 1, 0, ...members);
  }
  return out;
}

/** Checks the merged keys, families and values. Each problem names the file that declared the key or set the value. */
function finish(into: Collected, problems: string[]): EnvRegistry {
  const keys: EnvKey[] = [];
  for (const [name, declared] of into.keys) {
    const key = finishEntry('key', name, declared, problems);
    if (key) keys.push({ name, ...key });
  }
  const families: EnvFamily[] = [];
  for (const [name, declared] of into.families) {
    const fields = finishEntry('family', name, declared, problems);
    if (fields) families.push({ name, ...fields, members: [...(declared.fields.members ?? [])] });
  }
  const environments: Record<string, Record<string, string>> = {};
  for (const [environment, values] of into.environments) {
    const out: Record<string, string> = {};
    for (const [name, { path, value }] of values) {
      const where = `${path}: environment '${environment}'`;
      const familyName = [...into.families.keys()].find((f) => familyMember(f, name) !== undefined);
      const declared = into.keys.get(name)?.fields ?? (familyName === undefined ? undefined : into.families.get(familyName)?.fields);
      if (declared === undefined) problems.push(`${where}: key ${name} is not declared in any env.toml`);
      else if (!keyInEnvironment(declared, environment)) problems.push(`${where}: key ${name}: its 'environments' list leaves out this environment`);
      else if (typeof value !== 'string') problems.push(`${where}: key ${name}: value must be a string`);
      else if (/[\n\r]/.test(value)) problems.push(`${where}: key ${name}: value must be one line`);
      else if (declared.type !== undefined && !matchesType({ type: declared.type, enum: declared.enum }, value)) {
        problems.push(`${where}: key ${name}: value does not match type '${declared.type}'`);
      } else out[name] = value;
    }
    environments[environment] = out;
  }
  return { keys: expandFamilies(keys, families, environments), environments, families };
}

/**
 * Merges env.toml files in order: module files first, the project file last. A later file overrides
 * single fields of a key or a family and single values of an environment. Throws EnvRegistryError
 * with every problem.
 */
export async function loadEnvRegistry(paths: string[]): Promise<EnvRegistry> {
  const into: Collected = { keys: new Map(), families: new Map(), environments: new Map() };
  const problems: string[] = [];
  let cause: unknown;
  for (const path of paths) {
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch (error) {
      problems.push(`${path}: cannot read the file`);
      cause ??= error;
      continue;
    }
    let document: Record<string, unknown>;
    try {
      document = parse(text) as Record<string, unknown>;
    } catch (error) {
      // A TomlError quotes the source line, which can hold a value. Keep only its position, and no cause.
      if (!(error instanceof TomlError)) throw error;
      problems.push(`${path}: not valid TOML: line ${error.line}, column ${error.column}`);
      continue;
    }
    addFile(path, document, into, problems);
  }
  if (problems.length > 0) throw new EnvRegistryError(problems, { cause });
  const registry = finish(into, problems);
  if (problems.length > 0) throw new EnvRegistryError(problems);
  return registry;
}

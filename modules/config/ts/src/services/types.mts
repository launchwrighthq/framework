// `lw config types`: the TS source of typed accessors for every key of a registry, so code reads
// `cfg.feed.mode()` with the type of `feed.mode`.
import { z } from '@launchwrighthq/kernel';
import type { ConfigEntry, ConfigRegistry } from './registry.mts';

type JsonSchema = Record<string, unknown>;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const prop = (name: string): string => (IDENTIFIER.test(name) ? name : JSON.stringify(name));

const doc = (text: string, indent: string): string => (text ? `${indent}/** ${text.replace(/\*\//g, '* /')} */\n` : '');

const wrap = (t: string): string => (/[|&]/.test(t) && !t.startsWith('{') ? `(${t})` : t);

/** The TS type of a JSON Schema that zod exports. Anything it does not know is `unknown`. */
function tsType(s: JsonSchema | boolean | undefined, indent: string): string {
  if (s === undefined || s === true) return 'unknown';
  if (s === false) return 'never';
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(' | ') || 'never';
  const union = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  if (Array.isArray(union)) return union.map((v) => wrap(tsType(v, indent))).join(' | ') || 'never';
  if (Array.isArray(s.allOf)) return (s.allOf as JsonSchema[]).map((v) => wrap(tsType(v, indent))).join(' & ') || 'unknown';
  if (Array.isArray(s.type)) return s.type.map((t) => wrap(tsType({ ...s, type: t }, indent))).join(' | ');
  switch (s.type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      if (Array.isArray(s.prefixItems)) return `[${(s.prefixItems as JsonSchema[]).map((v) => tsType(v, indent)).join(', ')}]`;
      return `Array<${tsType(s.items as JsonSchema | undefined, indent)}>`;
    case 'object':
      return objectType(s, indent);
    default:
      return s.properties !== undefined ? objectType(s, indent) : 'unknown';
  }
}

function objectType(s: JsonSchema, indent: string): string {
  const props = (s.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set((s.required ?? []) as string[]);
  const inner = `${indent}  `;
  const lines = Object.entries(props).map(([name, p]) => `${inner}${prop(name)}${required.has(name) ? '' : '?'}: ${tsType(p, inner)};`);
  const extra = s.additionalProperties as JsonSchema | boolean | undefined;
  if (extra !== undefined && extra !== false) lines.push(`${inner}[key: string]: ${extra === true ? 'unknown' : tsType(extra, inner)};`);
  if (lines.length === 0) return extra === false ? 'Record<string, never>' : 'Record<string, unknown>';
  return `{\n${lines.join('\n')}\n${indent}}`;
}

/** The TS type of the value that `get` gives for `entry`: the zod output type. */
function valueType(entry: ConfigEntry, indent: string): string {
  const schema = z.toJSONSchema(entry.schema, { io: 'output', unrepresentable: 'any' }) as JsonSchema;
  return tsType(schema, indent);
}

type Tree = Map<string, Tree | ConfigEntry>;

function accessors(tree: Tree, indent: string): string {
  const lines: string[] = [];
  for (const [name, node] of tree) {
    if (node instanceof Map) {
      lines.push(`${indent}${prop(name)}: {\n${accessors(node, `${indent}  `)}${indent}},`);
      continue;
    }
    const call = node.flag ? `flag(${JSON.stringify(node.key)})` : `get(${JSON.stringify(node.key)})`;
    lines.push(`${doc(node.summary, indent)}${indent}${prop(name)}: ${call},`);
  }
  return lines.map((l) => `${l}\n`).join('');
}

export interface ConfigTypesOptions {
  /** The module specifier that the file imports the types from. Default `@launchwrighthq/config`. */
  importFrom?: string;
}

/**
 * The source of the typed accessor file:
 * - `ConfigValues`: the value type of each key.
 * - `FlagKey`: the keys that are feature flags.
 * - `typedConfig(config)`: one accessor per key in the key's sections. `cfg.feed.mode(opts?)` calls
 *   `getOrThrow`. A flag accessor `cfg.feed.new_ranking(actor)` calls `flags.enabled`.
 */
export function renderConfigTypes(registry: ConfigRegistry, opts: ConfigTypesOptions = {}): string {
  const from = opts.importFrom ?? '@launchwrighthq/config';
  // A family has no fixed key, so it has no accessor: read a member with `config.get(familyKey(...))`.
  const entries = [...registry.entries.values()].filter((e) => !e.family);
  const root: Tree = new Map();
  for (const entry of entries) {
    const parts = entry.key.split('.');
    const name = parts.pop() as string;
    let node = root;
    for (const part of parts) {
      const next = (node.get(part) as Tree | undefined) ?? new Map();
      node.set(part, next);
      node = next;
    }
    node.set(name, entry);
  }
  const values = entries.map((e) => `${doc(e.secret ? '[secret]' : e.summary, '  ')}  ${JSON.stringify(e.key)}: ${valueType(e, '  ')};`).join('\n');
  const flags = entries.filter((e) => e.flag).map((e) => JSON.stringify(e.key));
  const hasKeys = entries.some((e) => !e.flag);
  const imports = ['ConfigService', ...(flags.length > 0 ? ['FlagActor'] : []), ...(hasKeys ? ['ReadOptions'] : [])];
  const helpers = [
    hasKeys
      ? `  const get =
    <K extends keyof ConfigValues>(key: K) =>
    (opts?: ReadOptions): ConfigValues[K] =>
      config.getOrThrow<ConfigValues[K]>(key, opts);
`
      : '',
    flags.length > 0
      ? `  const flag =
    (key: FlagKey) =>
    (actor: FlagActor = {}): boolean =>
      config.flags.enabled(key, actor);
`
      : '',
  ].join('');
  return `// Generated by \`lw config types\`. Do not edit: run the command again after a registry change.
import type { ${imports.join(', ')} } from ${JSON.stringify(from)};

/** The value type of each dynamic config key. */
export interface ConfigValues {
${values}
}

/** The keys that are feature flags. */
export type FlagKey = ${flags.length > 0 ? flags.join(' | ') : 'never'};

/**
 * Typed accessors of the dynamic config: \`cfg.<section>.<key>()\`. A key accessor takes the read
 * options (\`{ tenantId }\`) and throws \`config.stored.invalid\` when the winning row is invalid. A
 * flag accessor takes the actor and gives on or off.
 */
export function typedConfig(${entries.length > 0 ? 'config' : '_config'}: ConfigService) {
${helpers}  return {
${accessors(root, '    ')}  };
}

export type TypedConfig = ReturnType<typeof typedConfig>;
`;
}

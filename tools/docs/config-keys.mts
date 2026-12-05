// Joins the config schema keys of a module with the meaning rows of its README.
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { joinConfig, type ConfigRow, type SchemaKey } from './config-join.mts';
import { readmeMeanings } from './readme-config.mts';
import type { ModuleSource } from './sources.mts';

export type { ConfigRow, SchemaKey };
export { joinConfig, readmeMeanings };

interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  anyOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema;
  required?: string[];
  default?: unknown;
}

function leafType(node: JsonSchema): string {
  if (node.enum) return node.enum.map(String).join(' | ');
  if (node.anyOf) return node.anyOf.map(leafType).join(' | ');
  if (Array.isArray(node.type)) return node.type.join(' | ');
  return node.type ?? 'unknown';
}

function leafDefault(node: JsonSchema): string | null {
  return node.default === undefined ? null : JSON.stringify(node.default);
}

// A key is required when it is in the `required` list of its parent, has no default,
// and every parent above it is required too: a key under an optional object is optional.
function walk(node: JsonSchema, prefix: string, required: boolean, out: SchemaKey[]): void {
  const extra = node.additionalProperties;
  const own = required && node.default === undefined;
  if (extra !== undefined && extra !== false && !node.properties) {
    const value = typeof extra === 'object' ? extra : {};
    out.push({ path: `${prefix}.<name>`, type: leafType(value), default: leafDefault(node), required: own });
    return;
  }
  if (node.properties) {
    const listed = new Set(node.required ?? []);
    for (const [name, child] of Object.entries(node.properties)) {
      walk(child, prefix ? `${prefix}.${name}` : name, own && listed.has(name), out);
    }
    return;
  }
  if (!prefix) return;
  const empty = node.type === undefined && !node.enum && !node.anyOf;
  out.push({ path: prefix, type: empty ? 'custom' : leafType(node), default: leafDefault(node), required: own });
}

export function schemaKeys(schema: z.ZodType): SchemaKey[] {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
  const out: SchemaKey[] = [];
  walk(json, '', true, out);
  return out;
}

function exportName(module: string): string {
  return `${module.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())}Config`;
}

export function chooseConfigExport(module: string, exports: Record<string, unknown>): z.ZodType {
  const named = exports[exportName(module)];
  if (named instanceof z.ZodType) return named;
  const objects = Object.values(exports).filter((value) => value instanceof z.ZodObject);
  if (objects.length === 1) return objects[0] as z.ZodType;
  throw new LaunchwrightError(
    'docs.config',
    `${module}: ts/src/config.mts exports no ${exportName(module)} and no single zod object`,
  );
}

async function loadSchema(source: ModuleSource, file: string): Promise<z.ZodType> {
  let loaded: Record<string, unknown>;
  try {
    loaded = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('docs.config', `${source.name}: cannot import ${file}`, { cause });
  }
  return chooseConfigExport(source.name, loaded);
}

export async function configTable(source: ModuleSource): Promise<{ rows: ConfigRow[]; errors: string[] }> {
  if (source.configFile === null) return { rows: [], errors: [] };
  const name = exportName(source.name);
  const schema = await loadSchema(source, source.configFile);
  let keys: SchemaKey[];
  try {
    keys = schemaKeys(schema);
  } catch (cause) {
    const reason = messageOf(cause);
    return { rows: [], errors: [`${source.name}: ${name} cannot convert to JSON Schema: ${reason}`] };
  }
  const { meanings, unread } = readmeMeanings(source.readme);
  const joined = joinConfig(source.name, keys, meanings);
  const errors = [...joined.errors];
  for (const raw of unread) errors.push(`${source.name}: README.md config row cannot be read: ${raw}`);
  return { rows: joined.rows, errors };
}

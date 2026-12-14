// The example of a catalogue entry that gives none: a request and an answer made from its input
// and output schemas, so each route of the docs and of the OpenAPI document shows one. A request
// holds the required fields and the fields with a default; an answer holds every field.
import { type EndpointExample, type JsonSchema, jsonSchema } from '@launchwrighthq/api';
import type { PartnerApiEntry } from './catalogue.mts';

/** The fixed values of the formats that a sample needs to parse. */
const FORMATS: Readonly<Record<string, string>> = {
  uuid: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d40',
  'date-time': '2026-12-01T10:00:00.000Z',
  date: '2026-12-01',
  email: 'partner@example.com',
  uri: 'https://example.com/',
  url: 'https://example.com/',
};

/** The words that a string without a format tries in order, against its pattern and its lengths. */
const WORDS = ['example', 'Spring', 'spring', 'USD', 'abc', 'a1', '1', 'A', 'example.com'] as const;

/** How deep a `$ref` may lead before the sample stops, so a recursive schema ends. */
const MAX_DEPTH = 12;

type Mode = 'request' | 'answer';

interface Walk {
  root: JsonSchema;
  mode: Mode;
  depth: number;
}

const isNull = (s: JsonSchema): boolean => s.type === 'null' || (Array.isArray(s.type) && s.type.length === 1 && s.type[0] === 'null');

function resolve(s: JsonSchema, w: Walk): JsonSchema {
  const ref = s.$ref;
  if (typeof ref !== 'string') return s;
  if (ref === '#') return w.root;
  const name = ref.replace(/^#\/\$defs\//, '');
  const defs = (w.root.$defs ?? {}) as Record<string, JsonSchema>;
  return defs[name] ?? {};
}

function stringOf(s: JsonSchema): string {
  const format = typeof s.format === 'string' ? FORMATS[s.format] : undefined;
  if (format !== undefined) return format;
  const min = typeof s.minLength === 'number' ? s.minLength : 0;
  const max = typeof s.maxLength === 'number' ? s.maxLength : Number.MAX_SAFE_INTEGER;
  const pattern = typeof s.pattern === 'string' ? new RegExp(s.pattern) : null;
  const fits = (v: string): boolean => v.length >= min && v.length <= max && (pattern === null || pattern.test(v));
  const word = WORDS.find(fits);
  if (word !== undefined) return word;
  return 'x'.repeat(Math.max(1, Math.min(min, max)));
}

function numberOf(s: JsonSchema, integer: boolean): number {
  let v = 1;
  if (typeof s.minimum === 'number' && s.minimum > v) v = s.minimum;
  if (typeof s.exclusiveMinimum === 'number' && s.exclusiveMinimum >= v) v = integer ? Math.floor(s.exclusiveMinimum) + 1 : s.exclusiveMinimum + 1;
  if (typeof s.maximum === 'number' && s.maximum < v) v = s.maximum;
  if (typeof s.exclusiveMaximum === 'number' && s.exclusiveMaximum <= v) v = integer ? Math.ceil(s.exclusiveMaximum) - 1 : s.exclusiveMaximum - 1;
  return integer ? Math.ceil(v) : v;
}

/** The fields of an object that a sample holds: every field of an answer; the required and defaulted fields of a request, else the first field. */
function fieldsOf(props: Record<string, JsonSchema>, required: readonly string[], mode: Mode): string[] {
  const names = Object.keys(props);
  if (mode === 'answer') return names;
  const kept = names.filter((n) => required.includes(n) || props[n]?.default !== undefined);
  return kept.length > 0 || names.length === 0 ? kept : names.slice(0, 1);
}

function objectOf(s: JsonSchema, w: Walk): Record<string, unknown> {
  const props = s.properties ?? {};
  const out: Record<string, unknown> = {};
  for (const name of fieldsOf(props, s.required ?? [], w.mode)) out[name] = sampleOf(props[name] ?? {}, w);
  return out;
}

function arrayOf(s: JsonSchema, w: Walk): unknown[] {
  if (Array.isArray(s.prefixItems)) return (s.prefixItems as JsonSchema[]).map((p) => sampleOf(p, w));
  const items = (s.items ?? {}) as JsonSchema;
  const count = Math.max(1, typeof s.minItems === 'number' ? s.minItems : 1);
  const size = typeof s.maxItems === 'number' ? Math.min(count, s.maxItems) : count;
  return Array.from({ length: size }, () => sampleOf(items, w));
}

function typedOf(s: JsonSchema, type: string, w: Walk): unknown {
  if (type === 'string') return stringOf(s);
  if (type === 'integer' || type === 'number') return numberOf(s, type === 'integer');
  if (type === 'boolean') return false;
  if (type === 'array') return arrayOf(s, w);
  if (type === 'object') return objectOf(s, w);
  return null;
}

/** A value that parses with the schema `s`. */
function sampleOf(raw: JsonSchema, w: Walk): unknown {
  if (w.depth > MAX_DEPTH) return null;
  const s = resolve(raw, w);
  const next: Walk = { ...w, depth: w.depth + 1 };
  if (s.const !== undefined) return s.const;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.examples) && s.examples.length > 0) return s.examples[0];
  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
  const branches = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  if (Array.isArray(branches) && branches.length > 0) return sampleOf(branches.find((b) => !isNull(resolve(b, w))) ?? branches[0] ?? {}, next);
  if (Array.isArray(s.allOf)) return Object.assign({}, ...(s.allOf as JsonSchema[]).map((b) => sampleOf(b, next)));
  const types = Array.isArray(s.type) ? s.type : s.type !== undefined ? [s.type] : s.properties !== undefined ? ['object'] : [];
  const type = types.find((t) => t !== 'null') ?? types[0];
  return type === undefined ? null : typedOf(s, type, next);
}

/** The sample of a zod schema in the form of a request or an answer. */
function sampleSchema(schema: NonNullable<PartnerApiEntry['output']>, io: 'input' | 'output'): unknown {
  const root = jsonSchema(schema, io);
  return sampleOf(root, { root, mode: io === 'input' ? 'request' : 'answer', depth: 0 });
}

const pathNames = (entry: PartnerApiEntry): string[] => [...entry.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1] as string);

/** The input of the generated example as typed values: what the input schema of the entry parses. */
export function exampleInput(entry: PartnerApiEntry): Record<string, unknown> {
  if (entry.input === undefined) return {};
  const input = (sampleSchema(entry.input, 'input') ?? {}) as Record<string, unknown>;
  const shape = jsonSchema(entry.input, 'input');
  for (const name of pathNames(entry)) {
    const field = shape.properties?.[name];
    if (!(name in input) && field !== undefined) input[name] = sampleOf(field, { root: shape, mode: 'request', depth: 0 });
  }
  return input;
}

const queryText = (v: unknown): string | null => (v === null || typeof v === 'object' ? null : String(v));

/**
 * The generated example of an entry: the path parameters, then the query of a GET or a DELETE or
 * the body of another method, and the answer. An entry with no output gives no answer.
 */
export function generatedExample(entry: PartnerApiEntry): EndpointExample {
  const names = pathNames(entry);
  const input = exampleInput(entry);
  const params = Object.fromEntries(names.map((n) => [n, queryText(input[n]) ?? n]));
  const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !names.includes(k)));
  const inQuery = entry.method === 'GET' || entry.method === 'DELETE';
  const query = Object.fromEntries(Object.entries(rest).flatMap(([k, v]) => (queryText(v) === null ? [] : [[k, queryText(v) as string]])));
  return {
    ...(names.length > 0 ? { params } : {}),
    ...(inQuery ? (Object.keys(query).length > 0 ? { query } : {}) : { body: rest }),
    ...(entry.output !== undefined ? { output: sampleSchema(entry.output, 'output') } : {}),
  };
}

/** The examples of an entry: its own, else one generated from its schemas. */
export const examplesOf = (entry: PartnerApiEntry): EndpointExample[] => (entry.examples !== undefined && entry.examples.length > 0 ? entry.examples : [generatedExample(entry)]);

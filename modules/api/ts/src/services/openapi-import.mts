// `lw api import`: an OpenAPI 3 document of another service (for example a FastAPI app) to one TS
// file with its types, a typed fetch client and an in-process fake for dev and tests.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pascal as pascalWords } from '@launchwrighthq/kernel/text';

/** The part of a JSON Schema that the import reads. */
export interface ImportSchema {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: ImportSchema[];
  oneOf?: ImportSchema[];
  allOf?: ImportSchema[];
  items?: ImportSchema;
  properties?: Record<string, ImportSchema>;
  additionalProperties?: ImportSchema | boolean;
  required?: string[];
  default?: unknown;
  example?: unknown;
  description?: string;
}

interface ImportParameter {
  name: string;
  in: string;
  required?: boolean;
  schema?: ImportSchema;
}

interface ImportOperation {
  operationId?: string;
  summary?: string;
  parameters?: ImportParameter[];
  requestBody?: { required?: boolean; content?: Record<string, { schema?: ImportSchema }> };
  responses?: Record<string, { content?: Record<string, { schema?: ImportSchema; example?: unknown }> }>;
}

/** The part of an OpenAPI 3 document that the import reads. */
export interface ImportDocument {
  openapi?: string;
  components?: { schemas?: Record<string, ImportSchema> };
  paths?: Record<string, Record<string, ImportOperation>>;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const literal = (v: unknown): string => JSON.stringify(v);
const key = (name: string): string => (IDENT.test(name) ? name : JSON.stringify(name));

/** A name in PascalCase, for example `job-service` gives `JobService`. */
export function pascal(text: string): string {
  const out = pascalWords(text);
  return /^[A-Za-z]/.test(out) ? out : `Api${out}`;
}

/** An operation id as a property name: letters, digits and `_`. */
function opName(id: string): string {
  const out = id.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z_]/.test(out) ? out : `op_${out}`;
}

function refName(prefix: string, ref: string): string {
  return prefix + pascal(ref.slice(ref.lastIndexOf('/') + 1));
}

/** The TS type of a schema. Every component type carries `prefix`, so none collides with a project type. */
function typeOf(s: ImportSchema | undefined, prefix: string): string {
  if (s === undefined) return 'unknown';
  if (s.$ref !== undefined) return refName(prefix, s.$ref);
  if (s.const !== undefined) return literal(s.const);
  if (s.enum !== undefined) return s.enum.map(literal).join(' | ');
  const variants = s.anyOf ?? s.oneOf;
  if (variants !== undefined) return variants.map((v) => wrapped(v, prefix)).join(' | ');
  if (s.allOf !== undefined) return s.allOf.map((v) => wrapped(v, prefix)).join(' & ');
  if (Array.isArray(s.type)) return s.type.map((t) => typeOf({ ...s, type: t }, prefix)).join(' | ');
  if (s.type === 'array') return `${s.items === undefined ? 'unknown' : wrapped(s.items, prefix)}[]`;
  if (s.type === 'integer' || s.type === 'number') return 'number';
  if (s.type === 'string' || s.type === 'boolean' || s.type === 'null') return s.type;
  if (s.properties !== undefined) return `{ ${fields(s, prefix).join(' ')} }`;
  if (typeof s.additionalProperties === 'object') return `Record<string, ${typeOf(s.additionalProperties, prefix)}>`;
  return s.type === 'object' ? 'Record<string, unknown>' : 'unknown';
}

function wrapped(s: ImportSchema, prefix: string): string {
  const t = typeOf(s, prefix);
  return s.anyOf || s.oneOf || s.allOf || s.enum || Array.isArray(s.type) ? `(${t})` : t;
}

/** A field outside `required` is optional. */
function fields(s: ImportSchema, prefix: string): string[] {
  const required = new Set(s.required ?? []);
  return Object.entries(s.properties ?? {}).map(([name, field]) => `${key(name)}${required.has(name) ? '' : '?'}: ${typeOf(field, prefix)};`);
}

interface Op {
  name: string;
  method: string;
  path: string;
  summary?: string;
  pathParams: ImportParameter[];
  query: ImportParameter[];
  body?: ImportSchema;
  bodyRequired: boolean;
  status: number;
  output?: ImportSchema;
  example?: unknown;
}

function operationsOf(doc: ImportDocument): Op[] {
  const out: Op[] = [];
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (op === undefined) continue;
      if (op.operationId === undefined) {
        throw new LaunchwrightError('api.import.operation', `${method.toUpperCase()} ${path} has no operationId. Each operation needs one.`, { context: { method, path } });
      }
      const params = op.parameters ?? [];
      const [statusText, answer] = Object.entries(op.responses ?? {})
        .filter(([s]) => /^2\d\d$/.test(s))
        .sort(([a], [b]) => Number(a) - Number(b))[0] ?? ['200', undefined];
      const json = answer?.content?.['application/json'];
      out.push({
        name: opName(op.operationId),
        method: method.toUpperCase(),
        path,
        ...(op.summary !== undefined ? { summary: op.summary } : {}),
        pathParams: params.filter((p) => p.in === 'path'),
        query: params.filter((p) => p.in === 'query'),
        ...(op.requestBody?.content?.['application/json']?.schema !== undefined ? { body: op.requestBody.content['application/json'].schema } : {}),
        bodyRequired: op.requestBody?.required === true,
        status: Number(statusText),
        ...(json?.schema !== undefined ? { output: json.schema } : {}),
        ...(json?.example !== undefined ? { example: json.example } : {}),
      });
    }
  }
  const seen = new Set<string>();
  for (const op of out) {
    if (seen.has(op.name)) throw new LaunchwrightError('api.import.duplicate', `Two operations have the name ${op.name}.`, { context: { name: op.name } });
    seen.add(op.name);
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** A sample value of a schema: its example, its default, its first enum value, else a zero value. */
export function sampleOf(s: ImportSchema | undefined, schemas: Record<string, ImportSchema>, depth = 0): unknown {
  if (s === undefined || depth > 8) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (s.$ref !== undefined) return sampleOf(schemas[s.$ref.slice(s.$ref.lastIndexOf('/') + 1)], schemas, depth + 1);
  if (s.const !== undefined) return s.const;
  if (s.enum !== undefined) return s.enum[0];
  const variants = s.anyOf ?? s.oneOf;
  if (variants !== undefined) return sampleOf(variants.find((v) => v.type !== 'null') ?? variants[0], schemas, depth + 1);
  if (s.allOf !== undefined) return Object.assign({}, ...s.allOf.map((v) => sampleOf(v, schemas, depth + 1)));
  const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type;
  if (type === 'array') return [];
  if (type === 'integer' || type === 'number') return 0;
  if (type === 'string') return '';
  if (type === 'boolean') return false;
  if (type === 'null') return null;
  if (s.properties !== undefined) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sampleOf(v, schemas, depth + 1)]));
  return type === 'object' ? {} : null;
}

function inputType(op: Op, prefix: string): string {
  const parts = [
    ...op.pathParams.map((p) => `${key(p.name)}: ${typeOf(p.schema, prefix)};`),
    ...op.query.map((p) => `${key(p.name)}${p.required ? '' : '?'}: ${typeOf(p.schema, prefix)};`),
    ...(op.body !== undefined ? [`body${op.bodyRequired ? '' : '?'}: ${typeOf(op.body, prefix)};`] : []),
  ];
  return parts.length === 0 ? 'Record<string, never>' : `{ ${parts.join(' ')} }`;
}

/**
 * The TS file of a document: the component types, an `<Name>Operations` map, the client
 * `create<Name>Client({ baseUrl, fetch?, headers? })` and the fake `fake<Name>(handlers)`, a
 * `fetch` that answers each operation from its handler or from a sample of its answer schema.
 */
export function renderImport(doc: ImportDocument, name: string, source: string): string {
  if (doc.paths === undefined || typeof doc.openapi !== 'string' || !doc.openapi.startsWith('3.')) {
    throw new LaunchwrightError('api.import.document', `${source} is not an OpenAPI 3 document with paths.`, { context: { source } });
  }
  const prefix = pascal(name);
  const schemas = doc.components?.schemas ?? {};
  const ops = operationsOf(doc);
  const lines = [`// GENERATED by \`lw api import ${source}\`. Do not edit. Run the command again after the document changes.`, ''];
  for (const [schemaName, schema] of Object.entries(schemas).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (schema.description !== undefined) lines.push(`/** ${schema.description.replace(/\*\//g, '* /').replace(/\n/g, ' ')} */`);
    if (schema.properties !== undefined && schema.anyOf === undefined && schema.oneOf === undefined && schema.allOf === undefined) {
      lines.push(`export interface ${refName(prefix, schemaName)} {`, ...fields(schema, prefix).map((f) => `  ${f}`), '}', '');
    } else {
      lines.push(`export type ${refName(prefix, schemaName)} = ${typeOf(schema, prefix)};`, '');
    }
  }
  lines.push(`/** The input and the answer of each operation. */`, `export interface ${prefix}Operations {`);
  for (const op of ops) lines.push(`  ${op.name}: { input: ${inputType(op, prefix)}; output: ${typeOf(op.output, prefix)} };`);
  lines.push('}', '');
  const table = Object.fromEntries(
    ops.map((op) => [
      op.name,
      { method: op.method, path: op.path, pathParams: op.pathParams.map((p) => p.name), query: op.query.map((p) => p.name), body: op.body !== undefined, status: op.status, sample: op.example ?? sampleOf(op.output, schemas) },
    ]),
  );
  lines.push(
    `/** The route of each operation. */`,
    `export const ${prefix.toUpperCase()}_OPERATIONS = ${JSON.stringify(table, null, 2)} as const;`,
    '',
    `/** A non-2xx answer of the service. */`,
    `export class ${prefix}Error extends Error {`,
    `  constructor(readonly status: number, readonly body: unknown) {`,
    `    super(\`${prefix}: HTTP \${status}\`);`,
    `  }`,
    `}`,
    '',
    `type ${prefix}Op = keyof ${prefix}Operations;`,
    `type ${prefix}Route = { method: string; path: string; pathParams: readonly string[]; query: readonly string[]; body: boolean; status: number; sample: unknown };`,
    '',
    `/** A typed client: one function per operation. \`fetch\` defaults to the global fetch. */`,
    `export function create${prefix}Client(opts: { baseUrl: string; fetch?: typeof fetch; headers?: Record<string, string> }): { [K in ${prefix}Op]: (input: ${prefix}Operations[K]['input']) => Promise<${prefix}Operations[K]['output']> } {`,
    `  const call = async (route: ${prefix}Route, input: Record<string, unknown>): Promise<unknown> => {`,
    `    let path = route.path;`,
    `    for (const p of route.pathParams) path = path.replace(\`{\${p}}\`, encodeURIComponent(String(input[p])));`,
    `    const url = new URL(opts.baseUrl.replace(/\\/$/, '') + path);`,
    `    for (const q of route.query) if (input[q] !== undefined) url.searchParams.set(q, String(input[q]));`,
    `    const res = await (opts.fetch ?? fetch)(url, {`,
    `      method: route.method,`,
    `      headers: { accept: 'application/json', ...(route.body ? { 'content-type': 'application/json' } : {}), ...opts.headers },`,
    `      ...(route.body && input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),`,
    `    });`,
    `    const text = await res.text();`,
    `    const body: unknown = text === '' ? null : JSON.parse(text);`,
    `    if (!res.ok) throw new ${prefix}Error(res.status, body);`,
    `    return body;`,
    `  };`,
    `  const routes = ${prefix.toUpperCase()}_OPERATIONS as Record<string, ${prefix}Route>;`,
    `  return Object.fromEntries(Object.entries(routes).map(([name, route]) => [name, (input: Record<string, unknown>) => call(route, input)])) as never;`,
    `}`,
    '',
    `/** A handler of the fake: the input of the operation in, the answer out. */`,
    `export type ${prefix}Handlers = { [K in ${prefix}Op]?: (input: ${prefix}Operations[K]['input']) => ${prefix}Operations[K]['output'] | Promise<${prefix}Operations[K]['output']> };`,
    '',
    `/**`,
    ` * An in-process fake of the service: a \`fetch\` for \`create${prefix}Client\`. An operation answers from its`,
    ` * handler, else from the example or a sample of its answer schema. An unknown route answers 404.`,
    ` */`,
    `export function fake${prefix}(handlers: ${prefix}Handlers = {}): typeof fetch {`,
    `  const routes = Object.entries(${prefix.toUpperCase()}_OPERATIONS as Record<string, ${prefix}Route>).map(([name, route]) => ({`,
    `    name,`,
    `    route,`,
    `    match: new RegExp(\`^\${route.path.replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&').replace(/\\\\?\\{([^}]+)\\\\?\\}/g, '(?<$1>[^/]+)')}$\`),`,
    `  }));`,
    `  const fn = async (target: string | URL | Request, init?: RequestInit): Promise<Response> => {`,
    `    const url = new URL(target instanceof Request ? target.url : String(target));`,
    `    const method = (init?.method ?? (target instanceof Request ? target.method : 'GET')).toUpperCase();`,
    `    for (const { name, route, match } of routes) {`,
    `      const m = route.method === method ? match.exec(url.pathname) : null;`,
    `      if (m === null) continue;`,
    `      const input: Record<string, unknown> = { ...Object.fromEntries(url.searchParams), ...(m.groups ?? {}) };`,
    `      if (typeof init?.body === 'string') input.body = JSON.parse(init.body);`,
    `      const handler = (handlers as Record<string, ((i: unknown) => unknown) | undefined>)[name];`,
    `      const value = handler === undefined ? route.sample : await handler(input);`,
    `      return Response.json(value, { status: route.status });`,
    `    }`,
    `    return Response.json({ detail: 'Not Found' }, { status: 404 });`,
    `  };`,
    `  return fn as typeof fetch;`,
    `}`,
  );
  return `${lines.join('\n').trimEnd()}\n`;
}

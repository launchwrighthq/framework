// The typed `fetch` client per version, written by `lw contract`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { camel, pascal } from '@launchwrighthq/kernel/text';
import type { Catalogue, CatalogueEntry } from './catalogue.mts';
import { type JsonSchema, jsonSchema } from './openapi.mts';

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const key = (name: string): string => (IDENT.test(name) ? name : JSON.stringify(name));

export { camel };

const PREFIX_OF: Record<string, string> = { PUT: 'replace', PATCH: 'update', DELETE: 'delete' };

/**
 * The client name of an entry: `[resource, action]`. A route id with a dot gives both
 * (`notes.list`). Else the path after the version: `GET /notes` is `notes.list`,
 * `GET /notes/:id` is `notes.get`, `POST /notes` is `notes.create`,
 * `POST /notes/:id/publish` is `notes.publish`.
 */
export function clientName(entry: CatalogueEntry): [string, string] {
  const id = entry.route.id;
  if (id !== undefined && id.includes('.')) {
    const dot = id.lastIndexOf('.');
    return [camel(id.slice(0, dot)), camel(id.slice(dot + 1))];
  }
  const parts = entry.path.split('/').filter((p) => p !== '');
  const at = entry.version === undefined ? -1 : parts.indexOf(entry.version);
  const after = parts.slice(at + 1);
  const statics = after.filter((p) => !p.startsWith(':') && p !== '*');
  const resource = camel(statics[0] ?? 'root') || 'root';
  const rest = statics.slice(1);
  if (rest.length > 0) {
    const base = rest.join('-');
    const prefix = PREFIX_OF[entry.method];
    return [resource, prefix === undefined ? camel(base) : camel(`${prefix}-${base}`)];
  }
  const endsWithParam = after.at(-1)?.startsWith(':') ?? false;
  const action = { GET: endsWithParam ? 'get' : 'list', POST: 'create', PUT: 'replace', PATCH: 'update', DELETE: 'delete' }[entry.method];
  return [resource, action];
}

/** A TS type of a JSON Schema. A `$ref` or an unknown form gives `unknown`. */
export function tsType(s: JsonSchema | boolean | undefined, indent = ''): string {
  if (s === undefined || s === true) return 'unknown';
  if (s === false) return 'never';
  if (typeof s.$ref === 'string') return 'unknown';
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join(' | ') || 'never';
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
    case 'array': {
      if (Array.isArray(s.prefixItems)) return `[${(s.prefixItems as JsonSchema[]).map((v) => tsType(v, indent)).join(', ')}]`;
      return `Array<${tsType(s.items as JsonSchema | undefined, indent)}>`;
    }
    case 'object':
      return objectType(s, indent);
    default:
      return s.properties !== undefined ? objectType(s, indent) : 'unknown';
  }
}

const wrap = (t: string): string => (/[|&]/.test(t) && !t.startsWith('{') ? `(${t})` : t);

function objectType(s: JsonSchema, indent: string): string {
  const props = s.properties ?? {};
  const required = new Set(s.required ?? []);
  const inner = `${indent}  `;
  const lines = Object.entries(props).map(([name, p]) => {
    const doc = typeof p.description === 'string' ? `${inner}/** ${p.description.replace(/\*\//g, '* /')} */\n` : '';
    return `${doc}${inner}${key(name)}${required.has(name) ? '' : '?'}: ${tsType(p, inner)};`;
  });
  const extra = s.additionalProperties;
  if (extra !== undefined && extra !== false) lines.push(`${inner}[key: string]: ${extra === true ? 'unknown' : tsType(extra as JsonSchema, inner)};`);
  if (lines.length === 0) return extra === false ? 'Record<string, never>' : 'Record<string, unknown>';
  return `{\n${lines.join('\n')}\n${indent}}`;
}

const RUNTIME = `export interface ApiClientOptions {
  /** The origin of the API, for example https://api.example.com. */
  baseUrl: string;
  /** A fetch function. Default: the global fetch. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Headers for each call, for example Authorization. */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
}

export interface CallOptions {
  /** Sent as Idempotency-Key on POST, PUT, PATCH and DELETE. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

/** A refusal of the API: the HTTP status and the error code of the body. */
export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;

  constructor(status: number, code: string, message: string, body: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

async function call(opts: ApiClientOptions, method: string, path: string, input: object | undefined, options: CallOptions | undefined): Promise<unknown> {
  const rest: Record<string, unknown> = { ...(input as Record<string, unknown> | undefined) };
  let url = path.replace(/:([A-Za-z0-9_]+)/g, (_match: string, name: string) => {
    const value = rest[name];
    delete rest[name];
    if (value === undefined || value === null) throw new TypeError(\`Missing path parameter \${name}\`);
    return encodeURIComponent(String(value));
  });
  const base = typeof opts.headers === 'function' ? await opts.headers() : (opts.headers ?? {});
  const headers: Record<string, string> = { accept: 'application/json', ...base, ...options?.headers };
  let body: string | undefined;
  if (method === 'GET' || method === 'DELETE') {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(rest)) {
      if (value !== undefined && value !== null) query.set(name, typeof value === 'object' ? JSON.stringify(value) : String(value));
    }
    const text = query.toString();
    if (text !== '') url += \`?\${text}\`;
  } else {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(rest);
  }
  if (options?.idempotencyKey !== undefined && method !== 'GET') headers['idempotency-key'] = options.idempotencyKey;
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = body;
  if (options?.signal !== undefined) init.signal = options.signal;
  const res = await (opts.fetch ?? fetch)(\`\${opts.baseUrl.replace(/\\/+$/, '')}\${url}\`, init);
  if (res.status === 204) return undefined;
  const type = res.headers.get('content-type') ?? '';
  const data: unknown = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const error = (data as { error?: { code?: unknown; message?: unknown } } | null)?.error;
    throw new ApiClientError(
      res.status,
      typeof error?.code === 'string' ? error.code : 'http.error',
      typeof error?.message === 'string' ? error.message : res.statusText,
      data,
    );
  }
  return data;
}
`;

/** The TS source of the typed client of every versioned entry. Two entries with one client name throw `api.client.collision`. */
export function renderClient(catalogue: Catalogue): string {
  const types: string[] = [];
  const tree = new Map<string, Map<string, Map<string, string>>>();
  const seen = new Map<string, CatalogueEntry>();
  for (const version of catalogue.versions) {
    for (const entry of catalogue.of(version)) {
      const [resource, action] = clientName(entry);
      const id = `${version}.${resource}.${action}`;
      const other = seen.get(id);
      if (other !== undefined) {
        throw new LaunchwrightError(
          'api.client.collision',
          `${other.method} ${other.path} and ${entry.method} ${entry.path} both give the client method ${id}. Give one a route id such as "${resource}.${action}2".`,
          { context: { method: id } },
        );
      }
      seen.set(id, entry);
      const name = pascal(`${version} ${resource} ${action}`);
      const input = jsonSchema(entry.endpoint.input, 'input');
      const output = entry.endpoint.output === undefined ? undefined : jsonSchema(entry.endpoint.output, 'output');
      types.push(`/** ${entry.endpoint.summary}: \`${entry.method} ${entry.path}\`. */`);
      types.push(`export type ${name}Input = ${tsType(input)};`);
      types.push(`export type ${name}Output = ${tsType(output)};`, '');
      const optional = (input.required ?? []).length === 0;
      const call = `(input${optional ? '?' : ''}: ${name}Input, options?: CallOptions): Promise<${name}Output> =>\n          call(opts, '${entry.method}', ${JSON.stringify(entry.path)}, input, options) as Promise<${name}Output>`;
      const byVersion = tree.get(version) ?? new Map<string, Map<string, string>>();
      const byResource = byVersion.get(resource) ?? new Map<string, string>();
      byResource.set(action, call);
      byVersion.set(resource, byResource);
      tree.set(version, byVersion);
    }
  }
  const body: string[] = [];
  for (const [version, resources] of tree) {
    body.push(`    ${key(version)}: {`);
    for (const [resource, actions] of resources) {
      body.push(`      ${key(resource)}: {`);
      for (const [action, fn] of actions) body.push(`        ${key(action)}: ${fn},`);
      body.push('      },');
    }
    body.push('    },');
  }
  return [
    '// Generated by `lw contract` from the API catalogue. Do not edit.',
    '/* eslint-disable */',
    '',
    RUNTIME,
    ...types,
    '/** The typed client: one object per version, one per resource, one function per endpoint. */',
    'export function createClient(opts: ApiClientOptions) {',
    '  return {',
    ...body,
    '  };',
    '}',
    '',
    'export type ApiClient = ReturnType<typeof createClient>;',
    '',
  ].join('\n');
}

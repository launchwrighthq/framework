// The typed `fetch` client per version, written by `lw contract`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { camel, pascal, tsType } from '@launchwrighthq/kernel/text';
import { type Catalogue, type CatalogueEntry, resourceSegments } from './catalogue.mts';
import { jsonSchema } from './openapi.mts';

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
  const after = resourceSegments(entry);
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
  /** Lets the call finish after the page closes. A browser limits the body to 64 KiB. */
  keepalive?: boolean;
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

/** A value of the path or the query. The API takes a number as a plain decimal, so an exponent such as 1e-7 is written out. */
function text(value: unknown): string {
  const plain = String(value);
  if (typeof value !== 'number' || !plain.includes('e')) return plain;
  return value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 17 });
}

async function call(opts: ApiClientOptions, method: string, path: string, input: object | undefined, options: CallOptions | undefined, file?: Blob | FormData): Promise<unknown> {
  const rest: Record<string, unknown> = { ...(input as Record<string, unknown> | undefined) };
  let url = path.replace(/:([A-Za-z0-9_]+)/g, (_match: string, name: string) => {
    const value = rest[name];
    delete rest[name];
    if (value === undefined || value === null) throw new TypeError(\`Missing path parameter \${name}\`);
    return encodeURIComponent(text(value));
  });
  const base = typeof opts.headers === 'function' ? await opts.headers() : (opts.headers ?? {});
  const headers: Record<string, string> = { accept: 'application/json', ...base, ...options?.headers };
  let body: string | Blob | FormData | undefined;
  if (method === 'GET' || method === 'DELETE' || file !== undefined) {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(rest)) {
      if (value !== undefined && value !== null) query.set(name, typeof value === 'object' ? JSON.stringify(value) : text(value));
    }
    const search = query.toString();
    if (search !== '') url += \`?\${search}\`;
    // fetch writes the content type of a form, because only it knows the boundary.
    if (file instanceof Blob) headers['content-type'] = file.type === '' ? 'application/octet-stream' : file.type;
    body = file;
  } else {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(rest);
  }
  if (options?.idempotencyKey !== undefined && method !== 'GET') headers['idempotency-key'] = options.idempotencyKey;
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = body;
  if (options?.signal !== undefined) init.signal = options.signal;
  if (options?.keepalive !== undefined) init.keepalive = options.keepalive;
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

/** One operation of the client: its place in the tree and its source. */
interface Operation {
  version: string;
  resource: string;
  action: string;
  /** The name of its own exported function, for example `v1NotesList`. */
  fn: string;
  /** The parameters after `opts`, and the arguments that pass them on. */
  params: string;
  args: string;
  output: string;
  /** The types and the exported function. */
  source: string[];
}

function operationOf(entry: CatalogueEntry, version: string): Operation {
  const [resource, action] = clientName(entry);
  const name = pascal(`${version} ${resource} ${action}`);
  const fn = camel(`${version} ${resource} ${action}`);
  const input = jsonSchema(entry.endpoint.input, 'input');
  const output = entry.endpoint.output === undefined ? undefined : jsonSchema(entry.endpoint.output, 'output');
  const optional = (input.required ?? []).length === 0;
  const { upload } = entry.endpoint;
  const file = upload === undefined ? '' : `file: ${upload === 'binary' ? 'Blob' : 'FormData'}, `;
  // The module keeps no key of an upload, so the option would promise a replay that never comes.
  const options = upload === undefined ? 'CallOptions' : "Omit<CallOptions, 'idempotencyKey'>";
  const params = `${file}input${optional ? '?' : ''}: ${name}Input, options?: ${options}`;
  const doc = `/** ${entry.endpoint.summary}: \`${entry.method} ${entry.path}\`. */`;
  return {
    version,
    resource,
    action,
    fn,
    params,
    args: `${upload === undefined ? '' : 'file, '}input, options`,
    output: `${name}Output`,
    source: [
      doc,
      `export type ${name}Input = ${tsType(input)};`,
      `export type ${name}Output = ${tsType(output)};`,
      doc,
      `export function ${fn}(opts: ApiClientOptions, ${params}): Promise<${name}Output> {`,
      `  return call(opts, '${entry.method}', ${JSON.stringify(entry.path)}, input, options${upload === undefined ? '' : ', file'}) as Promise<${name}Output>;`,
      '}',
      '',
    ],
  };
}

/** The operations of every versioned entry. Two entries with one client name or one function name throw `api.client.collision`. */
function operationsOf(catalogue: Catalogue): Operation[] {
  const seen = new Map<string, CatalogueEntry>();
  const out: Operation[] = [];
  for (const version of catalogue.versions) {
    for (const entry of catalogue.of(version)) {
      const op = operationOf(entry, version);
      const id = `${version}.${op.resource}.${op.action}`;
      const other = seen.get(op.fn);
      if (other !== undefined) {
        throw new LaunchwrightError(
          'api.client.collision',
          `${other.method} ${other.path} and ${entry.method} ${entry.path} both give the client method ${id}. Give one a route id such as "${op.resource}.${op.action}2".`,
          { context: { method: id } },
        );
      }
      seen.set(op.fn, entry);
      out.push(op);
    }
  }
  return out;
}

/** The members of the object that `createClient` gives: version, resource, action. */
function clientTree(operations: readonly Operation[]): string[] {
  const tree = new Map<string, Map<string, Operation[]>>();
  for (const op of operations) {
    const resources = tree.get(op.version) ?? new Map<string, Operation[]>();
    resources.set(op.resource, [...(resources.get(op.resource) ?? []), op]);
    tree.set(op.version, resources);
  }
  const lines: string[] = [];
  for (const [version, resources] of tree) {
    lines.push(`    ${key(version)}: {`);
    for (const [resource, ops] of resources) {
      lines.push(`      ${key(resource)}: {`);
      for (const op of ops) lines.push(`        ${key(op.action)}: (${op.params}): Promise<${op.output}> => ${op.fn}(opts, ${op.args}),`);
      lines.push('      },');
    }
    lines.push('    },');
  }
  return lines;
}

/**
 * The TS source of the typed client of every versioned entry. Each operation is an exported
 * function, so a bundler drops the ones that no page calls, and `createClient` holds them all. Two
 * entries with one client name throw `api.client.collision`.
 */
export function renderClient(catalogue: Catalogue): string {
  const operations = operationsOf(catalogue);
  return [
    '// Generated by `lw contract` from the API catalogue. Do not edit.',
    '/* eslint-disable */',
    '',
    RUNTIME,
    ...operations.flatMap((op) => op.source),
    '/** The typed client: one object per version, one per resource, one function per endpoint. */',
    'export function createClient(opts: ApiClientOptions) {',
    '  return {',
    ...clientTree(operations),
    '  };',
    '}',
    '',
    'export type ApiClient = ReturnType<typeof createClient>;',
    '',
  ].join('\n');
}

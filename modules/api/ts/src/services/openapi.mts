// OpenAPI 3.1 per version from the catalogue (the `api` contract), with zod 4's JSON Schema output.
import { z } from '@launchwrighthq/kernel';
import { UNSAFE_METHODS } from '@launchwrighthq/kernel/fetch';
import type { VersionConfig } from '../config.mts';
import type { Catalogue, CatalogueEntry } from './catalogue.mts';

export type JsonSchema = Record<string, unknown> & {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  description?: string;
};

/** The JSON Schema (draft 2020-12) of a zod schema, without `$schema`. `io` picks the input or the output form. */
export function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const out = z.toJSONSchema(schema, { io, unrepresentable: 'any', target: 'draft-2020-12' }) as JsonSchema;
  delete out.$schema;
  return out;
}

/** The input schema split into path, query and body parts. */
export interface SplitInput {
  path: Array<{ name: string; schema: JsonSchema }>;
  query: Array<{ name: string; schema: JsonSchema; required: boolean }>;
  /** The body schema, or undefined when the endpoint takes no body. */
  body?: JsonSchema;
}

/** Splits the input schema of an entry: path parameters, then query (GET, DELETE) or body (POST, PUT, PATCH). */
export function splitInput(entry: CatalogueEntry): SplitInput {
  const schema = jsonSchema(entry.endpoint.input, 'input');
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const path = entry.params.map((name) => ({ name, schema: props[name] ?? { type: 'string' } }));
  const rest = Object.entries(props).filter(([name]) => !entry.params.includes(name));
  if (entry.method === 'GET' || entry.method === 'DELETE') {
    return { path, query: rest.map(([name, s]) => ({ name, schema: s, required: required.has(name) })) };
  }
  if (schema.type !== 'object') return { path, query: [], body: schema };
  if (rest.length === 0) return { path, query: [] };
  const body: JsonSchema = { ...schema, properties: Object.fromEntries(rest) };
  const req = [...required].filter((n) => !entry.params.includes(n));
  if (req.length > 0) body.required = req;
  else delete body.required;
  return { path, query: [], body };
}

/** The JSON Schema of an idempotency key: `minLength` only when it is over 1. */
export function idempotencyKeySchema(length: { minLength: number; maxLength: number }): JsonSchema {
  return { type: 'string', ...(length.minLength > 1 ? { minLength: length.minLength } : {}), maxLength: length.maxLength };
}

/** `/v1/a/:id` gives `/v1/a/{id}`. */
export function openApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

/** The docs group of an entry: its first tag, else the first path part after the version. */
export function tagOf(entry: CatalogueEntry): string {
  const first = entry.endpoint.tags?.[0];
  if (first !== undefined) return first;
  const parts = entry.path.split('/').filter((p) => p !== '' && !p.startsWith(':'));
  const at = entry.version === undefined ? -1 : parts.indexOf(entry.version);
  return parts[at + 1] ?? parts[0] ?? 'default';
}

const ERROR_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'A stable code, for example api.input.invalid.' },
        message: { type: 'string', description: 'For people. It can change.' },
        fields: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } }, description: 'The field errors of a 400.' },
      },
      required: ['code', 'message'],
    },
  },
  required: ['error'],
};

const errorResponse = (description: string): Record<string, unknown> => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

function operation(entry: CatalogueEntry, version: VersionConfig | undefined): Record<string, unknown> {
  const ep = entry.endpoint;
  const split = splitInput(entry);
  const parameters: Array<Record<string, unknown>> = [
    ...split.path.map((p) => ({ name: p.name, in: 'path', required: true, schema: p.schema })),
    ...split.query.map((p) => ({ name: p.name, in: 'query', required: p.required, schema: p.schema })),
  ];
  const keyed = UNSAFE_METHODS.has(entry.method) && ep.idempotency;
  if (keyed) {
    parameters.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: false,
      description: 'A unique key. A repeat with the same key and body gets the stored response for 24 hours.',
      schema: idempotencyKeySchema(ep.idempotencyLength),
    });
  }
  const answers = ep.examples.filter((e) => e.output !== undefined && (e.status ?? ep.status) === ep.status);
  const named = (list: typeof ep.examples, pick: (e: (typeof ep.examples)[number]) => unknown): Record<string, unknown> =>
    Object.fromEntries(list.map((e, i) => [e.title ?? `example${i + 1}`, { value: pick(e) }]));
  const success: Record<string, unknown> = ep.output === undefined && answers.length === 0 ? { description: 'OK' } : {
    description: 'OK',
    content: {
      'application/json': {
        ...(ep.output !== undefined ? { schema: jsonSchema(ep.output, 'output') } : {}),
        ...(answers.length > 0 ? { examples: named(answers, (e) => e.output) } : {}),
      },
    },
  };
  const responses: Record<string, unknown> = { [ep.status]: success };
  if (parameters.length > 0 || split.body !== undefined) responses[400] = errorResponse('The input is not valid: `api.input.invalid` with `fields`.');
  if (ep.permission !== null) {
    responses[401] = errorResponse('No valid key or session: `api.auth.required`.');
    responses[403] = errorResponse('A missing permission or scope: `api.permission.denied`, `api.scope.missing`.');
  }
  if (keyed) responses[422] = errorResponse('The Idempotency-Key was used with another body: `api.idempotency.mismatch`.');
  if (ep.rateLimit !== undefined) responses[429] = errorResponse(`Over ${ep.rateLimit} for this caller: \`api.rate.limited\`, with Retry-After.`);
  for (const e of ep.errors) {
    const known = responses[e.status] as { description?: string } | undefined;
    const line = `\`${e.code}\`: ${e.description}`;
    responses[e.status] = errorResponse(known?.description !== undefined && e.status !== ep.status ? `${known.description} ${line}` : line);
  }
  const requests = ep.examples.filter((e) => (e.input ?? e.body) !== undefined);
  const op: Record<string, unknown> = {
    operationId: entry.tool,
    summary: ep.summary,
    ...(ep.description !== undefined ? { description: ep.description } : {}),
    tags: [tagOf(entry)],
    parameters,
    ...(split.body !== undefined
      ? { requestBody: { required: true, content: { 'application/json': { schema: split.body, ...(requests.length > 0 ? { examples: named(requests, (e) => e.input ?? e.body) } : {}) } } } }
      : {}),
    responses,
    'x-permission': ep.permission,
  };
  if (ep.deprecated || version?.status === 'deprecated') op.deprecated = true;
  if (entry.route.auth?.includes('api-key')) op.security = [{ apiKey: [] }];
  if (ep.mcp !== false) op['x-mcp-tool'] = { name: entry.tool, confirm: ep.mcp.confirm === true };
  if (ep.rateLimit !== undefined) op['x-rate-limit'] = ep.rateLimit;
  return op;
}

export interface OpenApiOptions {
  title: string;
  description?: string;
  /** The server address, for example `https://api.example.com`. */
  baseUrl: string;
  /** The state of the version from config `api.versions`. */
  state?: VersionConfig;
}

/** The OpenAPI 3.1 document of one version. */
export function openApiDocument(catalogue: Catalogue, version: string, opts: OpenApiOptions): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const entries = catalogue.of(version);
  for (const entry of entries) {
    const key = openApiPath(entry.path);
    paths[key] = { ...paths[key], [entry.method.toLowerCase()]: operation(entry, opts.state) };
  }
  const info: Record<string, unknown> = { title: opts.title, version };
  if (opts.description) info.description = opts.description;
  if (opts.state?.sunset !== undefined) info['x-sunset'] = opts.state.sunset;
  return {
    openapi: '3.1.0',
    jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
    info,
    servers: [{ url: opts.baseUrl }],
    tags: [...new Set(entries.map(tagOf))].sort().map((name) => ({ name })),
    paths,
    components: {
      schemas: { Error: ERROR_SCHEMA },
      securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer lw_...' } },
    },
  };
}

// The MCP server: JSON-RPC 2.0 over HTTP, stateless, JSON answers only (no server-sent events).
// One tool per catalogue entry with `mcp` set, and the resources of `MCP_RESOURCES`. A tool call
// runs the endpoint's own pipeline, so a tool and its HTTP route share the permission, scope, rate,
// input and audit rules.
import { type ErrorFacts, HTTP_ERROR_BODY, HttpError, type RequestContext } from '@launchwrighthq/http';
import { type Container, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { UNSAFE_METHODS } from '@launchwrighthq/kernel/fetch';
import { RBAC } from '@launchwrighthq/rbac';
import type { McpInstructions } from '../config.mts';
import { actorScopes, rbacActor } from './actor.mts';
import type { Catalogue, CatalogueEntry } from './catalogue.mts';
import { apiSettings } from './endpoint.mts';
import { errorFields, wireCode } from './errors.mts';
import { withIdempotency } from './idempotency.mts';
import { scopesAllow } from './scopes.mts';
import { type JsonSchema, jsonSchema } from './openapi.mts';
import { MCP_RESOURCES } from '../tokens.mts';

/** Newest first. `initialize` answers the client's version when it is in the list, else the first. */
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
/** The MCP code for an unknown resource URI. */
const RESOURCE_NOT_FOUND = -32002;

type Id = string | number | null;
export type RpcResponse = { jsonrpc: '2.0'; id: Id } & ({ result: unknown } | { error: { code: number; message: string } });

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: boolean };
}

export interface McpToolResult {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** One resource of the MCP server, in `MCP_RESOURCES`. `read` gives its text for one request. */
export interface McpResource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType: string;
  read(ctx: RequestContext): string | Promise<string>;
}

export interface McpToolOptions {
  /** An unsafe tool takes the `idempotencyKey` argument. Default: true (config `api.mcp.idempotencyArgument`). */
  idempotencyArgument?: boolean;
}

type Annotations = McpTool['annotations'];

/** Read-only for GET; else `McpOptions.annotations`, with DELETE destructive and PUT and DELETE idempotent by default. */
function annotationsOf(entry: CatalogueEntry): Annotations {
  const own = entry.endpoint.mcp === false ? undefined : entry.endpoint.mcp.annotations;
  if (entry.method !== 'GET') {
    const destructive = own?.destructive ?? entry.method === 'DELETE';
    const idempotent = own?.idempotent ?? (entry.method === 'PUT' || entry.method === 'DELETE');
    return { readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: false };
  }
  if (own !== undefined) {
    throw new LaunchwrightError('api.mcp.annotations', `MCP tool "${entry.tool}" is GET and read-only: remove mcp.annotations.`, { context: { tool: entry.tool } });
  }
  return { readOnlyHint: true, openWorldHint: false };
}

/** The MCP tool of an entry. A confirm tool needs `confirm: true`; an unsafe tool takes `idempotencyKey`. */
export function toolOf(entry: CatalogueEntry, opts: McpToolOptions = {}): McpTool {
  const ep = entry.endpoint;
  const base = (ep.mcp === false ? undefined : ep.mcp.inputSchema) ?? jsonSchema(ep.input, 'input');
  if (base.type !== 'object') {
    throw new LaunchwrightError('api.mcp.input', `The input of MCP tool "${entry.tool}" must be an object schema.`, { context: { tool: entry.tool } });
  }
  const properties: Record<string, JsonSchema> = { ...(base.properties ?? {}) };
  const required = [...(base.required ?? [])];
  const confirm = ep.mcp !== false && ep.mcp.confirm === true;
  if (confirm) {
    properties.confirm = { const: true, description: 'Set to true only after the user agrees to this change.' };
    required.push('confirm');
  }
  if (UNSAFE_METHODS.has(entry.method) && opts.idempotencyArgument !== false && ep.idempotency) {
    properties.idempotencyKey = { type: 'string', maxLength: 255, description: 'A unique key. A repeat with the same key gets the first result.' };
  }
  const inputSchema: JsonSchema = { ...base, type: 'object', properties };
  if (required.length > 0) inputSchema.required = required;
  else delete inputSchema.required;
  return {
    name: entry.tool,
    title: ep.title ?? ep.summary,
    description: [ep.summary, ep.description, confirm ? 'Ask the user before you call it, then pass confirm: true.' : undefined].filter(Boolean).join(' '),
    inputSchema,
    annotations: annotationsOf(entry),
  };
}

/** The resources bound to `MCP_RESOURCES`, or none. Two resources with one URI throw `api.mcp.resource`. */
export function mcpResources(c: Container): readonly McpResource[] {
  const list = c.has(MCP_RESOURCES) ? c.get(MCP_RESOURCES) : [];
  const seen = new Set<string>();
  for (const r of list) {
    if (seen.has(r.uri)) throw new LaunchwrightError('api.mcp.resource', `Two MCP resources have the URI "${r.uri}".`, { context: { uri: r.uri } });
    seen.add(r.uri);
  }
  return list;
}

/** The catalogue entries that are MCP tools. Each must have an object input (`api.mcp.input`). */
export function mcpEntries(catalogue: Catalogue): CatalogueEntry[] {
  const entries = catalogue.entries.filter((e) => e.endpoint.mcp !== false);
  for (const entry of entries) toolOf(entry);
  return entries;
}

export interface McpServerInfo {
  name: string;
  title: string;
  version: string;
  /** A text, or a function that `initialize` calls with the request context. */
  instructions?: string | McpInstructions;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const textResult = (value: unknown, isError: boolean): McpToolResult => ({
  content: [{ type: 'text', text: value === undefined ? 'null' : JSON.stringify(value) }],
  ...(isRecord(value) ? { structuredContent: value } : {}),
  ...(isError ? { isError: true } : {}),
});

/** The MCP server of one request. The caller is `ctx.actor`. */
export class McpServer {
  private held: Promise<Set<string>> | undefined;

  constructor(
    protected readonly ctx: RequestContext,
    protected readonly entries: readonly CatalogueEntry[],
    protected readonly info: McpServerInfo,
    protected readonly log: Logger,
  ) {}

  /** The HTTP status and body of one POST body: 200 with responses, 202 for notifications only, 400 for bad JSON. */
  async answer(text: string): Promise<{ status: number; body?: unknown }> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      return { status: 400, body: failure(null, PARSE_ERROR, 'Parse error') };
    }
    if (!Array.isArray(parsed)) {
      const response = await this.message(parsed);
      return response === null ? { status: 202 } : { status: 200, body: response };
    }
    const batchMax = apiSettings(this.ctx.container).mcp.batchMax;
    if (parsed.length === 0 || parsed.length > batchMax) return { status: 400, body: failure(null, INVALID_REQUEST, `A batch holds 1 to ${batchMax} messages`) };
    const out: RpcResponse[] = [];
    for (const message of parsed) {
      const response = await this.message(message);
      if (response !== null) out.push(response);
    }
    return out.length === 0 ? { status: 202 } : { status: 200, body: out };
  }

  /** The tools the caller may call: a public endpoint, or a leaf the caller holds and the scopes allow. */
  async tools(): Promise<McpTool[]> {
    const opts = { idempotencyArgument: this.idempotencyArgument() };
    const out: McpTool[] = [];
    for (const entry of this.entries) if (await this.visible(entry)) out.push(toolOf(entry, opts));
    return out;
  }

  /** The listed fields of each resource. */
  resources(): Array<Omit<McpResource, 'read'>> {
    return mcpResources(this.ctx.container).map(({ read: _read, ...listed }) => listed);
  }

  /** The text of one resource. An unknown URI is the MCP error -32002. */
  async readResource(uri: string): Promise<{ contents: Array<{ uri: string; mimeType: string; text: string }> }> {
    const resource = mcpResources(this.ctx.container).find((r) => r.uri === uri);
    if (resource === undefined) throw new RpcError(RESOURCE_NOT_FOUND, `Resource not found: ${uri}`);
    return { contents: [{ uri, mimeType: resource.mimeType, text: await resource.read(this.ctx) }] };
  }

  /** Runs one tool. A refusal is a tool result with `isError`, not a JSON-RPC error. */
  async call(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    const entry = this.entries.find((e) => e.tool === name);
    // A tool the caller may not call is the same unknown tool as a missing one.
    if (entry === undefined || !(await this.visible(entry))) throw new RpcError(INVALID_PARAMS, `Unknown tool: ${name}`);
    const ep = entry.endpoint;
    const { confirm, ...rest } = args;
    const { idempotencyKey: argKey, ...stripped } = rest;
    const keyed = this.idempotencyArgument() && ep.idempotency;
    const input = keyed ? stripped : rest;
    const idempotencyKey = keyed ? argKey : undefined;
    const params: Record<string, string> = {};
    for (const p of entry.params) if (typeof input[p] === 'string' || typeof input[p] === 'number') params[p] = String(input[p]);
    const ctx: RequestContext = { ...this.ctx, route: entry.route, params };
    if (ep.mcp !== false && ep.mcp.confirm === true && confirm !== true) {
      return this.refusal(ctx, new HttpError(400, 'api.mcp.confirm', 'This tool changes data. Ask the user, then call it again with confirm: true.'));
    }
    try {
      const run = (): Promise<unknown> => ep.run(ctx, input);
      if (idempotencyKey !== undefined && UNSAFE_METHODS.has(entry.method)) {
        if (typeof idempotencyKey !== 'string') throw new HttpError(400, 'api.idempotency.key', 'idempotencyKey must be a string');
        const done = await withIdempotency(ctx, idempotencyKey, `mcp ${entry.tool}`, input, run);
        return textResult(done.value instanceof Response ? await done.value.text() : done.value, false);
      }
      const value = await run();
      return textResult(value instanceof Response ? await value.text() : value, false);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      return this.refusal(ctx, err);
    }
  }

  /**
   * A refused call: `{ code, message, ...fields }` with the wire code and the fields of the error,
   * as on HTTP. A bound `HTTP_ERROR_BODY` shapes it from the same facts; a shaped `{ error: {...} }`
   * gives its inner object. `retryAfter` comes from the `Retry-After` header.
   */
  private refusal(ctx: RequestContext, err: HttpError): McpToolResult {
    const fields = errorFields(err);
    const facts: ErrorFacts = { status: err.status, code: wireCode(apiSettings(ctx.container), err.code), message: err.message, fields };
    let body: unknown = { code: facts.code, message: facts.message, ...fields };
    if (ctx.container.has(HTTP_ERROR_BODY)) {
      try {
        const shaped = ctx.get(HTTP_ERROR_BODY)(facts, ctx);
        if (shaped !== undefined) body = isRecord(shaped) && isRecord(shaped.error) ? shaped.error : shaped;
      } catch (shapeErr) {
        // As on HTTP, a broken shaper keeps the default body, so the caller still gets the code.
        this.log.error('api.mcp.error_body.failed', { path: ctx.route?.path, error: messageOf(shapeErr) });
      }
    }
    const retry = Number(err.headers['retry-after']);
    if (isRecord(body) && Number.isFinite(retry) && retry > 0) body = { ...body, retryAfter: retry };
    return textResult(body, true);
  }

  private idempotencyArgument(): boolean {
    return apiSettings(this.ctx.container).mcp.idempotencyArgument;
  }

  private async visible(entry: CatalogueEntry): Promise<boolean> {
    const p = entry.endpoint.permission;
    if (p === null) return true;
    const cfg = apiSettings(this.ctx.container);
    const scopes = actorScopes(this.ctx);
    if (scopes !== undefined && !scopesAllow(scopes, p, cfg.scopes.aliases)) return false;
    if (scopes !== undefined && (entry.endpoint.authorize ?? cfg.authorize) === 'scopes') return true;
    if (this.held === undefined) {
      const actor = rbacActor(this.ctx);
      this.held = this.ctx.get(RBAC).permissionsOf(actor.userId, actor.tenantId);
    }
    return (await this.held).has(p);
  }

  private async message(message: unknown): Promise<RpcResponse | null> {
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      const id = isRecord(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null;
      return failure(id, INVALID_REQUEST, 'Not a JSON-RPC 2.0 request');
    }
    if (message.id === undefined) return null;
    if (typeof message.id !== 'string' && typeof message.id !== 'number') return failure(null, INVALID_REQUEST, 'id must be a string or a number');
    const id = message.id;
    const params = message.params ?? {};
    if (!isRecord(params)) return failure(id, INVALID_PARAMS, 'params must be an object');
    try {
      return { jsonrpc: '2.0', id, result: await this.method(message.method, params) };
    } catch (err) {
      if (err instanceof RpcError) return failure(id, err.code, err.message);
      this.log.error('api.mcp.failed', {
        method: message.method,
        code: err instanceof LaunchwrightError ? err.code : 'api.mcp.internal',
        error: messageOf(err),
      });
      return failure(id, INTERNAL_ERROR, 'Internal error');
    }
  }

  private async method(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        const instructions = typeof this.info.instructions === 'function' ? await this.info.instructions(this.ctx) : this.info.instructions;
        return {
          protocolVersion: MCP_PROTOCOL_VERSIONS.find((v) => v === asked) ?? MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false }, ...(this.resources().length > 0 ? { resources: { listChanged: false } } : {}) },
          serverInfo: { name: this.info.name, title: this.info.title, version: this.info.version },
          ...(instructions !== undefined ? { instructions } : {}),
        };
      }
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: await this.tools() };
      case 'tools/call': {
        if (typeof params.name !== 'string') throw new RpcError(INVALID_PARAMS, 'name must be a string');
        const args = params.arguments ?? {};
        if (!isRecord(args)) throw new RpcError(INVALID_PARAMS, 'arguments must be an object');
        return this.call(params.name, args);
      }
      default:
        return this.resourceMethod(method, params);
    }
  }

  /** `resources/*`, when the app binds at least one resource. Else the method is not found. */
  private async resourceMethod(method: string, params: Record<string, unknown>): Promise<unknown> {
    const listed = this.resources();
    if (listed.length === 0 || !method.startsWith('resources/')) throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`);
    switch (method) {
      case 'resources/list':
        return { resources: listed };
      case 'resources/templates/list':
        return { resourceTemplates: [] };
      case 'resources/read':
        if (typeof params.uri !== 'string') throw new RpcError(INVALID_PARAMS, 'uri must be a string');
        return this.readResource(params.uri);
      default:
        throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }
}

function failure(id: Id, code: number, message: string): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

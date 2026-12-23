import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HTTP_ERROR_BODY, HttpError, routes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiConfig, buildCatalogue, endpoint, MCP_PROMPTS, MCP_RESOURCES, type McpPrompt, type McpResource, mcpEntries, mcpPrompts, mcpResources, toolOf, z } from '../../../src/index.mts';
import { gate, gatedTable } from '../../support/gated-routes.mts';
import { store } from '../../support/routes.mts';
import { AUDIT, bearer, bootApi, EDITOR, json, READER, T1, type TestApi } from '../../support/api.mts';

const STAMP = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };

let api: TestApi;
let editorKey: string;
beforeEach(async () => {
  api = await bootApi({ stamp: STAMP });
  editorKey = await api.key(EDITOR, ['notes.read', 'notes.write', 'notes.publish']);
});
afterEach(async () => api.close());

let next = 1;
const rpc = (method: string, params?: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id: next++, method, ...(params !== undefined ? { params } : {}) });

async function mcp(key: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await api.hono.request('/mcp', json(body, bearer(key)));
  return { status: res.status, body: res.status === 202 ? undefined : await res.json() };
}

describe('MCP server', () => {
  it('answers initialize with the asked protocol version and the server info', async () => {
    const { body } = await mcp(editorKey, rpc('initialize', { protocolVersion: '2025-06-18' }));
    expect(body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'launchwright', version: STAMP.version } });
    const old = await mcp(editorKey, rpc('initialize', { protocolVersion: '2020-01-01' }));
    expect(old.body.result.protocolVersion).toBe('2025-11-25');
  });

  it('lists the tools the caller may call, with confirm and idempotencyKey arguments', async () => {
    const { body } = await mcp(editorKey, rpc('tools/list'));
    const tools = body.result.tools as Array<{ name: string; inputSchema: any; annotations: any }>;
    expect(tools.map((t) => t.name)).toEqual(['get_v1_notes', 'get_v1_notes_id', 'post_v1_notes', 'post_v1_notes_id_publish']);
    const publish = tools.find((t) => t.name === 'post_v1_notes_id_publish');
    expect(publish?.inputSchema.required).toEqual(['id', 'confirm']);
    expect(publish?.inputSchema.properties.confirm).toMatchObject({ const: true });
    expect(publish?.inputSchema.properties.idempotencyKey).toMatchObject({ type: 'string' });
    expect(publish?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(publish).toMatchObject({ title: 'Publish a note', description: 'Publish a note Ask the user before you call it, then pass confirm: true.' });
    expect(tools[0]?.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    const reader = await api.key(READER, ['notes.read']);
    const readerTools = (await mcp(reader, rpc('tools/list'))).body.result.tools.map((t: { name: string }) => t.name);
    expect(readerTools).toEqual(['get_v1_notes', 'get_v1_notes_id']);
  });

  it('runs a tool through the endpoint pipeline', async () => {
    const { body } = await mcp(editorKey, rpc('tools/call', { name: 'get_v1_notes_id', arguments: { id: 'c2' } }));
    expect(body.result.structuredContent).toEqual({ id: 'c2', name: 'Draft', status: 'published' });
    expect(body.result.isError).toBeUndefined();
    const bad = await mcp(editorKey, rpc('tools/call', { name: 'post_v1_notes', arguments: { name: 'x' } }));
    expect(bad.body.result.isError).toBe(true);
    expect(bad.body.result.structuredContent).toMatchObject({ code: 'api.input.invalid', fields: { name: [expect.any(String)] } });
  });

  it('needs confirm: true for a confirm tool, and records the audit row with via mcp', async () => {
    const refused = await mcp(editorKey, rpc('tools/call', { name: 'post_v1_notes_id_publish', arguments: { id: 'c1' } }));
    expect(refused.body.result).toMatchObject({ isError: true, structuredContent: { code: 'api.mcp.confirm' } });
    expect(store.rows.get('c1')?.status).toBe('draft');
    const done = await mcp(editorKey, rpc('tools/call', { name: 'post_v1_notes_id_publish', arguments: { id: 'c1', confirm: true } }));
    expect(done.body.result.structuredContent).toMatchObject({ id: 'c1', status: 'published' });
    const [row] = (await api.app.get(AUDIT).query({ tenantId: T1, limit: 5 })).rows;
    expect(row).toMatchObject({ via: 'mcp', action: 'notes.publish', entityId: 'c1' });
  });

  it('runs a tool once per idempotencyKey', async () => {
    const call = rpc('tools/call', { name: 'post_v1_notes', arguments: { name: 'Sage', idempotencyKey: 'mk-1' } });
    const a = await mcp(editorKey, call);
    const b = await mcp(editorKey, { ...call, id: 999 });
    expect(b.body.result.structuredContent).toEqual(a.body.result.structuredContent);
    expect(store.creates).toBe(1);
  });

  it('treats a hidden tool as unknown', async () => {
    const reader = await api.key(READER, ['notes.read']);
    const { body } = await mcp(reader, rpc('tools/call', { name: 'post_v1_notes_id_publish', arguments: { id: 'c1', confirm: true } }));
    expect(body.error).toEqual({ code: -32602, message: 'Unknown tool: post_v1_notes_id_publish' });
  });

  it('follows JSON-RPC: batches, notifications, unknown methods and bad JSON', async () => {
    const batch = await mcp(editorKey, [rpc('ping'), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc('nope')]);
    expect(batch.status).toBe(200);
    expect(batch.body).toEqual([
      { jsonrpc: '2.0', id: expect.any(Number), result: {} },
      { jsonrpc: '2.0', id: expect.any(Number), error: { code: -32601, message: 'Method not found: nope' } },
    ]);
    expect((await mcp(editorKey, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const parse = await api.hono.request('/mcp', { method: 'POST', headers: bearer(editorKey, { 'content-type': 'text/plain' }), body: '{nope' });
    expect(parse.status).toBe(400);
    expect(((await parse.json()) as { error: { code: number } }).error.code).toBe(-32700);
    const badJson = await api.hono.request('/mcp', { method: 'POST', headers: bearer(editorKey, { 'content-type': 'application/json' }), body: '{nope' });
    expect({ status: badJson.status, body: await badJson.json() }).toEqual({ status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } } });
    expect((await mcp(editorKey, { id: 1, method: 'ping' })).body.error.code).toBe(-32600);
    expect((await api.hono.request('/mcp', { headers: bearer(editorKey) })).status).toBe(405);
  });

  it('answers 401 with the resource metadata link without a bearer', async () => {
    const res = await api.hono.request('/mcp', json(rpc('ping')));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"');
    const bad = await api.hono.request('/mcp', json(rpc('ping'), bearer('lwo_at_nope')));
    expect(bad.status).toBe(401);
    expect(bad.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('refuses an MCP endpoint whose input is not an object', () => {
    const e = endpoint({ summary: 'x', input: z.array(z.string()), permission: null, mcp: true, handle: () => null });
    const cat = buildCatalogue([routes((r) => r.post('/x', e))]);
    expect(() => mcpEntries(cat)).toThrow(expect.objectContaining({ code: 'api.mcp.input' }));
    expect(() => toolOf(cat.entries[0] as never)).toThrow(expect.objectContaining({ code: 'api.mcp.input' }));
  });
});

const renameLabel = endpoint({
  title: 'Rename a label',
  summary: 'Renames a label.',
  description: 'The label keeps its id.',
  input: z.strictObject({ id: z.string(), name: z.string() }),
  permission: null,
  mcp: { annotations: { destructive: true, idempotent: false } },
  handle: ({ input }) => input,
});
const labelTable = routes((r) => r.api({ version: 'v1', auth: 'api-key' }, (a) => a.put('/labels/:id', renameLabel)));

describe('MCP tool options', () => {
  it('keeps the idempotencyKey argument on by default', () => {
    expect(apiConfig.parse({}).mcp.idempotencyArgument).toBe(true);
  });

  it('names a tool by its title and takes the annotations of the endpoint', () => {
    const [entry] = buildCatalogue([labelTable]).entries;
    expect(toolOf(entry!)).toMatchObject({
      title: 'Rename a label',
      description: 'Renames a label. The label keeps its id.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    });
  });

  it('refuses annotations on a read-only GET tool', () => {
    const e = endpoint({ summary: 'Read it', permission: null, mcp: { annotations: { destructive: true } }, handle: () => null });
    expect(() => mcpEntries(buildCatalogue([routes((r) => r.get('/read', e))]))).toThrow(expect.objectContaining({ code: 'api.mcp.annotations' }));
  });

  it('passes idempotencyKey to the input when config api.mcp.idempotencyArgument is false', async () => {
    const off = await bootApi({ stamp: STAMP, api: { mcp: { idempotencyArgument: false } } }, 'test', [labelTable]);
    try {
      const key = await off.key(EDITOR, ['notes.write']);
      const send = async (body: unknown): Promise<any> => (await (await off.hono.request('/mcp', json(body, bearer(key)))).json()) as any;
      const tools = (await send(rpc('tools/list'))).result.tools as Array<{ name: string; inputSchema: any }>;
      expect(tools.find((t) => t.name === 'post_v1_notes')?.inputSchema.properties).toEqual({ name: { type: 'string', minLength: 2 } });
      const call = rpc('tools/call', { name: 'post_v1_notes', arguments: { name: 'Sage', idempotencyKey: 'mk-1' } });
      await send(call);
      await send({ ...call, id: 999 });
      expect(store.creates).toBe(2);
      const strict = await send(rpc('tools/call', { name: 'put_v1_labels_id', arguments: { id: 'l1', name: 'x', idempotencyKey: 'mk-2' } }));
      expect(strict.result).toMatchObject({ isError: true, structuredContent: { code: 'api.input.invalid' } });
    } finally {
      await off.close();
    }
  });

  it('runs the endpoint gate on a tool call', async () => {
    const gated = await bootApi({ stamp: STAMP }, 'test', [gatedTable]);
    try {
      gate.refuse = true;
      const key = await gated.key(EDITOR, ['notes.write']);
      const res = await gated.hono.request('/mcp', json(rpc('tools/call', { name: 'post_v1_gated', arguments: { name: 'a' } }), bearer(key)));
      expect(((await res.json()) as any).result).toMatchObject({ isError: true, structuredContent: { code: 'account.pending' } });
    } finally {
      gate.refuse = false;
      await gated.close();
    }
  });
});

const reference: McpResource = {
  uri: 'notes://reference',
  name: 'reference',
  title: 'Notes reference',
  description: 'Every note route in Markdown.',
  mimeType: 'text/markdown',
  read: (ctx) => `# Notes for ${ctx.actor?.id ?? 'nobody'}`,
};

describe('MCP resources', () => {
  it('lists and reads the resources of MCP_RESOURCES and announces the capability', async () => {
    api.app.instance(MCP_RESOURCES, [reference]);
    const init = await mcp(editorKey, rpc('initialize'));
    expect(init.body.result.capabilities).toEqual({ tools: { listChanged: false }, resources: { listChanged: false } });
    const list = await mcp(editorKey, rpc('resources/list'));
    expect(list.body.result).toEqual({ resources: [{ uri: 'notes://reference', name: 'reference', title: 'Notes reference', description: 'Every note route in Markdown.', mimeType: 'text/markdown' }] });
    const read = await mcp(editorKey, rpc('resources/read', { uri: 'notes://reference' }));
    expect(read.body.result).toEqual({ contents: [{ uri: 'notes://reference', mimeType: 'text/markdown', text: `# Notes for ${EDITOR.userId}` }] });
    expect((await mcp(editorKey, rpc('resources/templates/list'))).body.result).toEqual({ resourceTemplates: [] });
  });

  it('answers -32002 for an unknown URI and -32602 without a URI', async () => {
    api.app.instance(MCP_RESOURCES, [reference]);
    expect((await mcp(editorKey, rpc('resources/read', { uri: 'notes://nope' }))).body.error).toEqual({ code: -32002, message: 'Resource not found: notes://nope' });
    expect((await mcp(editorKey, rpc('resources/read', {}))).body.error).toEqual({ code: -32602, message: 'uri must be a string' });
  });

  it('keeps resources off when no resource is bound', async () => {
    const init = await mcp(editorKey, rpc('initialize'));
    expect(init.body.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect((await mcp(editorKey, rpc('resources/list'))).body.error).toEqual({ code: -32601, message: 'Method not found: resources/list' });
  });

  it('refuses two resources with one URI', () => {
    api.app.instance(MCP_RESOURCES, [reference, { ...reference, name: 'copy' }]);
    expect(() => mcpResources(api.app)).toThrow(expect.objectContaining({ code: 'api.mcp.resource' }));
  });
});

describe('MCP prompts and items per caller', () => {
  const summary: McpPrompt = { name: 'summary', arguments: [{ name: 'topic', required: true }], text: (args, ctx) => `${args.topic} for ${ctx.actor?.id}` };
  const editorOnly = async (ctx: { actor?: { id: string } }): Promise<boolean> => ctx.actor?.id === EDITOR.userId;

  it('lists and gets the prompts of MCP_PROMPTS and announces the capability', async () => {
    api.app.instance(MCP_PROMPTS, [summary]);
    expect((await mcp(editorKey, rpc('initialize'))).body.result.capabilities).toEqual({ tools: { listChanged: false }, prompts: { listChanged: false } });
    expect((await mcp(editorKey, rpc('prompts/list'))).body.result).toEqual({ prompts: [{ name: 'summary', arguments: [{ name: 'topic', required: true }] }] });
    const got = await mcp(editorKey, rpc('prompts/get', { name: 'summary', arguments: { topic: 'notes' } }));
    expect(got.body.result).toEqual({ messages: [{ role: 'user', content: { type: 'text', text: `notes for ${EDITOR.userId}` } }] });
  });

  it('refuses two prompts with one name', () => {
    api.app.instance(MCP_PROMPTS, [summary, { ...summary }]);
    expect(() => mcpPrompts(api.app)).toThrow(expect.objectContaining({ code: 'api.mcp.prompt' }));
  });

  it('hides a prompt and a resource from a caller that visible refuses', async () => {
    api.app.instance(MCP_PROMPTS, [summary, { ...summary, name: 'secret', visible: editorOnly }]);
    api.app.instance(MCP_RESOURCES, [reference, { ...reference, uri: 'notes://secret', name: 'secret', visible: editorOnly }]);
    const names = async (key: string): Promise<string[][]> => [
      (await mcp(key, rpc('prompts/list'))).body.result.prompts.map((p: { name: string }) => p.name),
      (await mcp(key, rpc('resources/list'))).body.result.resources.map((r: { name: string }) => r.name),
    ];
    const readerKey = await api.key(READER, ['notes.read']);
    expect(await names(editorKey)).toEqual([['summary', 'secret'], ['reference', 'secret']]);
    expect(await names(readerKey)).toEqual([['summary'], ['reference']]);
    expect((await mcp(readerKey, rpc('prompts/get', { name: 'secret', arguments: { topic: 'x' } }))).body.error).toEqual({ code: -32602, message: 'Unknown prompt: secret' });
    expect((await mcp(readerKey, rpc('resources/read', { uri: 'notes://secret' }))).body.error).toEqual({ code: -32002, message: 'Resource not found: notes://secret' });
    expect((await mcp(editorKey, rpc('resources/list'))).body.result.resources[1]).not.toHaveProperty('visible');
  });

  it('answers as a server without prompts when the caller sees none', async () => {
    api.app.instance(MCP_PROMPTS, [{ ...summary, visible: editorOnly }]);
    const readerKey = await api.key(READER, ['notes.read']);
    expect((await mcp(readerKey, rpc('initialize'))).body.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect((await mcp(readerKey, rpc('prompts/list'))).body.error.code).toBe(-32601);
  });
});

interface McpWire {
  config: Record<string, unknown>;
  initialize: { serverInfo: Record<string, string> };
  tool: { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, boolean> };
  refusal: {
    error: { status: number; code: string; message: string; fields: Record<string, unknown>; retryAfter: string };
    errorCodes: Record<string, string>;
    message: string;
    result: Record<string, unknown>;
  };
}

const wire = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'wire', 'mcp.json'), 'utf8')) as McpWire;

const updateLabel = endpoint({
  title: wire.tool.title,
  summary: wire.tool.description,
  input: z.object({ id: z.uuid(), parent: z.uuid().nullable().optional(), enabled: z.boolean().optional() }),
  permission: null,
  mcp: { name: wire.tool.name, inputSchema: wire.tool.inputSchema },
  handle: ({ input }) => input,
});

const heldNote = endpoint({
  summary: 'Send a note',
  input: z.object({ to: z.string() }),
  permission: null,
  mcp: true,
  handle: () => {
    const e = wire.refusal.error;
    throw new HttpError(e.status, e.code, e.message, { fields: e.fields, headers: { 'retry-after': e.retryAfter } });
  },
});

const wireTable = routes((r) =>
  r.api({ version: 'v1', auth: 'api-key' }, (a) => {
    a.patch('/labels/:id', updateLabel);
    a.post('/sends', heldNote);
  }),
);

const send = async (t: TestApi, body: unknown): Promise<any> => {
  const key = await t.key(EDITOR, ['notes.read']);
  return (await t.hono.request('/mcp', json(body, bearer(key)))).json();
};

const holdCall = (): Record<string, unknown> => rpc('tools/call', { name: 'post_v1_sends', arguments: { to: 'a' } });

describe('MCP options of a moved server', () => {
  let moved: TestApi | undefined;
  afterEach(async () => moved?.close());

  it('names the server version of api.mcp.serverVersion in initialize', async () => {
    moved = await bootApi({ stamp: STAMP, api: wire.config }, 'test', [wireTable]);
    expect((await send(moved, rpc('initialize'))).result.serverInfo).toEqual(wire.initialize.serverInfo);
  });

  it('lists a tool with the mcp.inputSchema of the endpoint as recorded', async () => {
    moved = await bootApi({ stamp: STAMP, api: wire.config }, 'test', [wireTable]);
    const tools = (await send(moved, rpc('tools/list'))).result.tools as Array<{ name: string }>;
    expect(tools.find((t) => t.name === wire.tool.name)).toEqual(wire.tool);
  });

  it('adds idempotencyKey to a given input schema by default', () => {
    const entry = buildCatalogue([wireTable]).tool(wire.tool.name);
    const schema = toolOf(entry!).inputSchema;
    expect(Object.keys(schema.properties ?? {})).toEqual([...Object.keys(wire.tool.inputSchema.properties as object), 'idempotencyKey']);
  });

  it('calls an instructions function at each initialize and at no other method', async () => {
    let text = 'first';
    const seen: string[] = [];
    const instructions = (ctx: { actor?: { id: string } }): string => {
      seen.push(ctx.actor?.id ?? 'nobody');
      return `${text} text`;
    };
    moved = await bootApi({ stamp: STAMP, api: { mcp: { instructions } } });
    expect((await send(moved, rpc('initialize'))).result.instructions).toBe('first text');
    text = 'second';
    await send(moved, rpc('tools/list'));
    expect((await send(moved, rpc('initialize'))).result.instructions).toBe('second text');
    expect(seen).toEqual([EDITOR.userId, EDITOR.userId]);
  });

  it('keeps the fields and the Retry-After of an HttpError in a tool refusal', async () => {
    moved = await bootApi({ stamp: STAMP }, 'test', [wireTable]);
    const e = wire.refusal.error;
    const result = (await send(moved, holdCall())).result;
    expect([result.isError, result.structuredContent]).toEqual([true, { code: e.code, message: e.message, ...e.fields, retryAfter: Number(e.retryAfter) }]);
  });

  it('shapes a tool refusal with HTTP_ERROR_BODY from the facts of the HTTP route', async () => {
    moved = await bootApi({ stamp: STAMP, api: { errorCodes: wire.refusal.errorCodes } }, 'test', [wireTable]);
    const paths: string[] = [];
    moved.app.instance(HTTP_ERROR_BODY, (facts, ctx) => {
      paths.push(ctx.route?.path ?? '');
      return { error: { code: facts.code, message: `held by rule ${String(facts.fields.rule)}`, ...facts.fields } };
    });
    const result = (await send(moved, holdCall())).result;
    expect(result.structuredContent).toEqual(wire.refusal.result);
    expect(JSON.parse(result.content[0].text)).toEqual(wire.refusal.result);
    expect(paths).toEqual(['/v1/sends']);
  });

  it('keeps the default refusal body when the shaper throws', async () => {
    moved = await bootApi({ stamp: STAMP }, 'test', [wireTable]);
    moved.app.instance(HTTP_ERROR_BODY, () => {
      throw new Error('broken shaper');
    });
    expect((await send(moved, holdCall())).result.structuredContent).toMatchObject({ code: wire.refusal.error.code, ...wire.refusal.error.fields });
  });
});

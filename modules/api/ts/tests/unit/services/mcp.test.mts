import { routes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCatalogue, endpoint, mcpEntries, toolOf, z } from '../../../src/index.mts';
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

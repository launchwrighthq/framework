// The MCP servers of other hosts (`MCP_HOSTS`): `/mcp` and the OAuth metadata of a host that
// matches go to its own handlers, with the options of `McpServer` (a tool filter, own resources and
// prompts). The key length of an endpoint narrows the Idempotency-Key, on HTTP and on MCP.
import { type HandlerFn, routes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { endpoint, MCP_HOSTS, type McpHost, McpServer, toolOf, z } from '../../src/index.mts';
import { bearer, bootApi, EDITOR, json, type TestApi } from '../support/api.mts';

const OTHER = 'other.example.com';

let api: TestApi;
let editorKey: string;
let counted = 0;

const countNote = endpoint({
  summary: 'Count a note',
  input: z.object({ name: z.string() }),
  permission: 'notes.write',
  idempotency: { minLength: 8, maxLength: 16 },
  mcp: true,
  handle: () => ({ n: (counted += 1) }),
});
const countTable = routes((r) => r.api({ version: 'v1', auth: 'api-key' }, (a) => a.post('/counts', countNote)));

/** A host whose server shows only `get_v1_notes`, one resource and one prompt, for a fixed caller. */
function otherHost(): McpHost {
  const mcp: HandlerFn = async ({ ctx }) => {
    ctx.actor = { id: EDITOR.userId, userId: EDITOR.userId, tenantId: EDITOR.tenantId, via: 'mcp' } as NonNullable<typeof ctx.actor>;
    const server = new McpServer(ctx, api.catalogue.entries, { name: 'other', title: 'Other', version: '1' }, api.app.log, {
      filter: (entry) => entry.tool === 'get_v1_notes',
      resources: [{ uri: 'other://guide', name: 'guide', mimeType: 'text/markdown', read: () => '# Guide' }],
      prompts: [{ name: 'summary', arguments: [{ name: 'topic', required: true }], text: (args) => `Sum up ${args.topic ?? ''}` }],
    });
    const answer = await server.answer(await ctx.req.clone().text());
    return Response.json(answer.body, { status: answer.status });
  };
  return { name: 'other', matches: (ctx) => (ctx.host ?? ctx.url.host) === OTHER, mcp, authorizationServer: () => ({ issuer: `https://${OTHER}` }), protectedResource: () => ({ resource: `https://${OTHER}/mcp` }) };
}

beforeEach(async () => {
  counted = 0;
  api = await bootApi({}, 'test', [countTable]);
  api.app.instance(MCP_HOSTS, [otherHost()]);
  editorKey = await api.key(EDITOR, ['notes.read', 'notes.write']);
});
afterEach(async () => api.close());

const rpc = async (host: string, method: string, params: Record<string, unknown> = {}): Promise<any> => {
  const res = await api.hono.request(`https://${host}/mcp`, json({ jsonrpc: '2.0', id: 1, method, params }, bearer(editorKey)));
  return res.json();
};

describe('MCP_HOSTS', () => {
  it('gives the metadata of a matching host to its own handlers', async () => {
    const own = await (await api.hono.request(`https://${OTHER}/.well-known/oauth-protected-resource/mcp`)).json();
    const meta = await (await api.hono.request(`https://${OTHER}/.well-known/oauth-authorization-server`)).json();
    const module = (await (await api.hono.request('https://api.example.com/.well-known/oauth-protected-resource/mcp')).json()) as { resource: string };
    expect([own, meta, module.resource]).toEqual([{ resource: `https://${OTHER}/mcp` }, { issuer: `https://${OTHER}` }, 'https://api.example.com/mcp']);
  });

  it('lists only the tools that the filter of the host admits', async () => {
    const other = await rpc(OTHER, 'tools/list');
    const module = await rpc('api.example.com', 'tools/list');
    expect(other.result.tools.map((t: { name: string }) => t.name)).toEqual(['get_v1_notes']);
    expect(module.result.tools.length).toBeGreaterThan(1);
  });

  it('answers the prompts and the resources of the host', async () => {
    const init = await rpc(OTHER, 'initialize');
    expect(init.result.capabilities).toEqual({ tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } });
    expect((await rpc(OTHER, 'prompts/list')).result).toEqual({ prompts: [{ name: 'summary', arguments: [{ name: 'topic', required: true }] }] });
    expect((await rpc(OTHER, 'prompts/get', { name: 'summary', arguments: { topic: 'notes' } })).result).toEqual({ messages: [{ role: 'user', content: { type: 'text', text: 'Sum up notes' } }] });
    expect((await rpc(OTHER, 'prompts/get', { name: 'summary' })).error.code).toBe(-32602);
    expect((await rpc(OTHER, 'resources/read', { uri: 'other://guide' })).result.contents[0].text).toBe('# Guide');
  });

  it('keeps the prompt methods unknown on a server without prompts', async () => {
    expect((await rpc('api.example.com', 'prompts/list')).error).toEqual({ code: -32601, message: 'Method not found: prompts/list' });
  });
});

describe('endpoint() idempotency length', () => {
  it('refuses a key outside the length of the endpoint and keeps one inside it', async () => {
    const post = (key: string) => api.hono.request('/v1/counts', json({ name: 'a' }, bearer(editorKey, { 'idempotency-key': key })));
    const short = await post('k-1');
    expect([short.status, ((await short.json()) as { error: { code: string } }).error.code]).toEqual([400, 'api.idempotency.key']);
    await post('key-0001');
    const again = await post('key-0001');
    expect([await again.json(), again.headers.get('idempotent-replayed')]).toEqual([{ n: 1 }, 'true']);
  });

  it('gives the length to the MCP argument and to the OpenAPI header', async () => {
    const entry = api.catalogue.tool('post_v1_counts');
    expect(toolOf(entry!).inputSchema.properties?.idempotencyKey).toMatchObject({ type: 'string', minLength: 8, maxLength: 16 });
    const doc = (await (await api.hono.request('/openapi/v1.json')).json()) as any;
    const header = doc.paths['/v1/counts'].post.parameters.find((p: { name: string }) => p.name === 'Idempotency-Key');
    expect(header.schema).toEqual({ type: 'string', minLength: 8, maxLength: 16 });
  });

  it('refuses a length outside 1 to 255 when the endpoint is declared', () => {
    const declare = () => endpoint({ summary: 'Bad', permission: null, idempotency: { minLength: 0 }, handle: () => null });
    expect(declare).toThrow(expect.objectContaining({ code: 'api.endpoint.idempotency' }));
  });
});

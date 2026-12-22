// The MCP server of the partner host with a partner API key: the 401 that starts OAuth, the tools,
// the prompts and the resources of the caller, and the hidden tool that reads as unknown.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FRAMEWORK_PROMPTS, PARTNER_API_ACCESS } from '../../../../src/api/index.mts';
import type { PartnerRow } from '../../../../src/index.mts';
import { type ApiApp, apiApp, OTHER_TENANT, PARTNER_HOST, SYSTEM } from '../../../support/partner-api.mts';

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
});
afterEach(async () => {
  await t.close();
});

describe('partnerMcpHost', () => {
  it('answers 401 with the resource metadata without a bearer', async () => {
    const out = await t.rpc(PARTNER_HOST, undefined, 'tools/list');
    expect([out.status, out.res.headers.get('www-authenticate')]).toEqual([401, `Bearer resource_metadata="https://${PARTNER_HOST}/.well-known/oauth-protected-resource"`]);
  });

  it('calls a tool with a key and keeps a write once per idempotencyKey', async () => {
    const key = await t.key(partner, owner);
    const args = { name: 'Spring', idempotencyKey: 'mcp-create-1' };
    const first = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'links_create', arguments: args });
    const again = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'links_create', arguments: args });
    expect(again.body.result.structuredContent.id).toBe(first.body.result.structuredContent.id);
    const list = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'links_list', arguments: {} });
    expect(list.body.result.structuredContent.rows.map((r: { name: string }) => r.name)).toEqual(['Spring']);
  });

  it('refuses a key of another tenant with 403', async () => {
    const key = await t.key(partner, owner);
    t.onHostOf(OTHER_TENANT);
    const out = await t.rpc(PARTNER_HOST, key, 'tools/list');
    expect([out.status, out.body.error.code]).toEqual([403, 'api.key.tenant']);
  });

  it('hides a tool whose leaf the person lacks and calls it unknown', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['goals.read']);
    const key = await t.key(partner, member);
    const names = (await t.rpc(PARTNER_HOST, key, 'tools/list')).body.result.tools.map((tool: { name: string }) => tool.name);
    expect([names.includes('goals_list'), names.includes('links_list')]).toEqual([true, false]);
    const called = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'links_list', arguments: {} });
    expect(called.body.error).toEqual({ code: -32602, message: 'Unknown tool: links_list' });
  });

  it('lists only the prompts whose tools the caller may call', async () => {
    const all = (await t.rpc(PARTNER_HOST, await t.key(partner, owner), 'prompts/list')).body.result.prompts.map((p: { name: string }) => p.name);
    expect(all).toEqual(FRAMEWORK_PROMPTS.map((p) => p.name));
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['goals.read']);
    // Each framework prompt needs a Stats or Links tool, so this server has no prompt at all.
    const some = await t.rpc(PARTNER_HOST, await t.key(partner, member), 'prompts/list');
    expect(some.body.error).toEqual({ code: -32601, message: 'Method not found: prompts/list' });
  });

  it('reads the reference of the caller as a resource', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['goals.read']);
    const read = await t.rpc(PARTNER_HOST, await t.key(partner, member), 'resources/read', { uri: 'partner-api://reference' });
    const text: string = read.body.result.contents[0].text;
    expect([text.includes('`GET /v1/partner/goals`'), text.includes('`GET /v1/partner/links`')]).toEqual([true, false]);
  });

  it('refuses a key while the API switch of the partner is off', async () => {
    const key = await t.key(partner, owner);
    await t.app.get(PARTNER_API_ACCESS).set(partner, { enabled: false }, SYSTEM);
    const out = await t.rpc(PARTNER_HOST, key, 'tools/list');
    expect([out.status, out.body.error.code]).toEqual([401, 'partners.api.off']);
  });
});

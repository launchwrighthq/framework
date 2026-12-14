// The hosts and the channels of the partner API. With `partners.host` set, the partner host answers
// the partner API beside the partner console, `/mcp` and the OAuth metadata answer on both console
// hosts with the server of each host, and each write through a key or MCP records its channel.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../../src/index.mts';
import { type ApiApp, apiApp, CONSOLE_HOST, PARTNER_HOST, TENANT } from '../../../support/partner-api.mts';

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

const channels = async (): Promise<Array<string | null>> => (await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.link.create', limit: 10 })).rows.map((r) => r.via).sort();

describe('the partner host', () => {
  it('answers the partner API and nothing of the operator', async () => {
    const bearer = await t.key(partner, owner);
    const me = await t.call('/v1/partner/me', { host: PARTNER_HOST, bearer });
    expect([me.status, (await me.json()).partner.slug]).toEqual([200, partner.slug]);
    expect((await t.call(`/v1/console/partners/${partner.slug}`, { host: PARTNER_HOST })).status).toBe(404);
  });
});

describe('/mcp and the OAuth metadata', () => {
  it.each([PARTNER_HOST, CONSOLE_HOST])('answer on %s with the server of that host', async (host) => {
    const mcp = await t.rpc(host, undefined, 'tools/list');
    expect([mcp.status, mcp.res.headers.get('www-authenticate')]).toEqual([401, `Bearer resource_metadata="https://${host}/.well-known/oauth-protected-resource"`]);
    const meta = await t.call('/.well-known/oauth-authorization-server', { host });
    expect([meta.status, (await meta.json()).issuer]).toEqual([200, `https://${host}`]);
    const resource = await t.call('/.well-known/oauth-protected-resource/mcp', { host });
    expect([resource.status, (await resource.json()).resource]).toEqual([200, `https://${host}/mcp`]);
  });
});

describe('the channel of a write', () => {
  it('records api-key for a key on HTTP and mcp for a key on MCP', async () => {
    const bearer = await t.key(partner, owner);
    expect((await t.call('/v1/partner/links', { host: PARTNER_HOST, bearer, json: { name: 'By key' }, headers: { 'idempotency-key': 'channel-key-1' } })).status).toBe(200);
    const called = await t.rpc(PARTNER_HOST, bearer, 'tools/call', { name: 'links_create', arguments: { name: 'By agent', idempotencyKey: 'channel-mcp-1' } });
    expect(called.body.result.isError).not.toBe(true);
    expect(await channels()).toEqual(['api-key', 'mcp']);
  });

  it('records session for a console write', async () => {
    const jar = await t.session(owner);
    expect((await t.call('/v1/partner-console/links', { host: PARTNER_HOST, jar, json: { name: 'In console' } })).status).toBe(200);
    expect(await channels()).toEqual(['session']);
  });
});

// The partner API catalogue: each entry is a route, an MCP tool, a docs section and an OpenAPI
// operation, a write replays its first answer for one Idempotency-Key, and the operator gets a proxy
// tool for each entry that is not a payout request.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_KEY_LENGTH, PARTNER_API, type PartnerApiEntry, referenceMarkdown, referenceOpenApi } from '../../../../src/api/index.mts';
import { type PartnerRow, partners } from '../../../../src/index.mts';
import { PARTNER_LINKS } from '../../../../src/services/registries-tokens.mts';
import { type ApiApp, apiApp, CONSOLE_HOST, PARTNER_HOST, SYSTEM } from '../../../support/partner-api.mts';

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

const all = (): boolean => true;

describe('buildPartnerApi', () => {
  it('makes each entry a route, a tool, a docs section and an OpenAPI operation', async () => {
    const api = t.app.get(PARTNER_API);
    const routeIds = new Set(api.table.routes.map((r) => r.id));
    const markdown = referenceMarkdown(api, 'https://app.example.com', all);
    const doc = referenceOpenApi(api, 'https://app.example.com', all) as { paths: Record<string, Record<string, { operationId: string }>> };
    const operations = new Set(Object.values(doc.paths).flatMap((ops) => Object.values(ops).map((op) => op.operationId)));
    const missing = api.entries.flatMap((e: PartnerApiEntry) => [
      ...(routeIds.has(`partners.api.${e.tool}`) ? [] : [`route ${e.tool}`]),
      ...(api.catalogue.tool(e.tool) === undefined ? [`tool ${e.tool}`] : []),
      ...(markdown.includes(`\`${e.method} /v1/partner${e.path}\``) ? [] : [`docs ${e.tool}`]),
      ...(operations.has(e.tool) ? [] : [`operation ${e.tool}`]),
    ]);
    expect(missing).toEqual([]);
    expect(api.entries.length).toBe(api.catalogue.entries.length);
  });

  it('lists every tool of the partner to the owner with a write key', async () => {
    const api = t.app.get(PARTNER_API);
    const listed = await t.rpc(PARTNER_HOST, await t.key(partner, owner), 'tools/list');
    // A new partner has the campaigns switch on and the payments, bots and broadcasts switches off, so their entries stay hidden.
    const off = new Set(['payments', 'bots', 'broadcasts']);
    const expected = api.entries.filter((e) => e.feature === undefined || !off.has(e.feature)).map((e) => e.tool);
    expect(listed.body.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(expected.sort());
  });
});

describe('the payment figures of the partner API', () => {
  const countsOf = (body: { rows: Array<{ counts: object }> }): string[] => Object.keys(body.rows[0]?.counts ?? {});

  /** The answers of one key: the links by route and by MCP tool, and the tiles of `stats_totals`. */
  async function figures(key: string): Promise<{ route: string[]; tool: string[]; tiles: string[] }> {
    const route = await (await t.call('/v1/partner/links', { bearer: key })).json();
    const tool = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'links_list', arguments: {} });
    const totals = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'stats_totals', arguments: {} });
    return { route: countsOf(route), tool: countsOf(tool.body.result.structuredContent), tiles: Object.keys(totals.body.result.structuredContent.tiles) };
  }

  beforeEach(async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    await t.app.get(PARTNER_LINKS).create(partner, { name: 'Ads' }, { ...SYSTEM, userId: owner });
  });

  it('reach the key of the owner by route and by tool, and leave both when the payments switch goes off', async () => {
    const key = await t.key(partner, owner);
    const on = await figures(key);
    expect([on.route.includes('revenueMinor'), on.tool.includes('revenueMinor'), on.tiles.includes('payingUsers')]).toEqual([true, true, true]);
    await t.db.update(partners).set({ paymentsVisible: false }).where(eq(partners.id, partner.id));
    const off = await figures(key);
    expect([off.route.includes('revenueMinor'), off.tool.includes('revenueMinor')]).toEqual([false, false]);
    expect(off.tiles.sort()).toEqual(['goalMet', 'newUsers', 'opens']);
  });

  it('stay out of the answers to the key of a member without payments.read', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['links.read', 'overview.read']);
    const seen = await figures(await t.key(partner, member));
    expect([seen.route.includes('opens'), seen.route.includes('revenueMinor'), seen.tool.includes('revenueMinor')]).toEqual([true, false, false]);
    expect(seen.tiles.sort()).toEqual(['goalMet', 'newUsers', 'opens']);
  });
});

describe('Idempotency-Key on a partner write', () => {
  it('gives the first answer to a repeat of the same key and body', async () => {
    const key = await t.key(partner, owner);
    const post = () => t.call('/v1/partner/links', { bearer: key, json: { name: 'Spring' }, headers: { 'idempotency-key': 'create-0001' } });
    const first = await (await post()).json();
    const again = await post();
    expect([(await again.json()).id, again.headers.get('idempotent-replayed')]).toEqual([first.id, 'true']);
    expect((await (await t.call('/v1/partner/links', { bearer: key })).json()).rows).toHaveLength(1);
  });

  it('refuses a key shorter than the partner API takes', async () => {
    const short = 'k'.repeat(API_KEY_LENGTH.minLength - 1);
    const res = await t.call('/v1/partner/links', { bearer: await t.key(partner, owner), json: { name: 'Spring' }, headers: { 'idempotency-key': short } });
    expect([res.status, (await res.json()).error.code]).toEqual([400, 'api.idempotency.key']);
  });
});

describe('proxy tools of the operator', () => {
  it('gives an operator partner_<tool> for each entry that is not a payout request', async () => {
    const op = (await t.signUp('operator')).userId;
    await t.grant(op, ['partners.read']);
    const listed = await t.rpc(CONSOLE_HOST, await t.operatorKey(op, ['partners.read']), 'tools/list');
    const names: string[] = listed.body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['partner_links_list', 'partner_stats_totals']));
    expect(names.filter((n) => n.startsWith('partner_payouts_request') || n === 'partner_requests_withdraw' || n === 'partner_links_create')).toEqual([]);
  });

  it('runs the entry in the operator view of the partner of the slug', async () => {
    const op = (await t.signUp('operator')).userId;
    await t.grant(op, ['partners.read']);
    await t.call('/v1/partner/links', { bearer: await t.key(partner, owner), json: { name: 'Spring' } });
    const called = await t.rpc(CONSOLE_HOST, await t.operatorKey(op, ['partners.read']), 'tools/call', { name: 'partner_links_list', arguments: { slug: 'acme' } });
    expect(called.body.result.structuredContent.rows.map((r: { name: string }) => r.name)).toEqual(['Spring']);
  });
});

// The cross-partner tool of the operator MCP: `partners_totals` lists every partner with its figures
// for an operator with `partners.read`, and no partner key reaches it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ledger } from '../../../../src/schema.mts';
import { type ApiApp, apiApp, CONSOLE_HOST, PARTNER_HOST, TENANT } from '../../../support/partner-api.mts';

let t: ApiApp;
beforeEach(async () => {
  t = await apiApp();
});
afterEach(async () => {
  await t.close();
});

async function operatorKey(leaves: string[]): Promise<string> {
  const op = (await t.signUp(`operator-${leaves.join('-')}`)).userId;
  await t.grant(op, leaves);
  return t.operatorKey(op, leaves);
}

describe('partners_totals', () => {
  it('gives the operator every partner with its figures of the range', async () => {
    const acme = await t.partner((await t.signUp('owner-acme')).userId, 'acme');
    await t.partner((await t.signUp('owner-beta')).userId, 'beta');
    const at = t.clock.date();
    await t.db.insert(ledger).values({ tenantId: TENANT, partnerId: acme.id, kind: 'share', amountMinor: 900, currency: 'USD', earnedAt: at, availableAt: at });
    const called = await t.rpc(CONSOLE_HOST, await operatorKey(['partners.read']), 'tools/call', { name: 'partners_totals', arguments: { range: '7d' } });
    const body = called.body.result.structuredContent;
    expect(body.partners.map((p: { slug: string }) => p.slug)).toEqual(['acme', 'beta']);
    expect([body.earned, body.partners[0].owed]).toEqual([[{ currency: 'USD', minor: 900 }], [{ currency: 'USD', minor: 900 }]]);
  });

  it('lists the tool for an operator and not on the partner host', async () => {
    const operator = await t.rpc(CONSOLE_HOST, await operatorKey(['partners.read']), 'tools/list');
    expect(operator.body.result.tools.map((tool: { name: string }) => tool.name)).toContain('partners_totals');
    const owner = (await t.signUp('owner-gamma')).userId;
    const partner = await t.partner(owner, 'gamma');
    const listed = await t.rpc(PARTNER_HOST, await t.key(partner, owner, 'read'), 'tools/list');
    expect(listed.body.result.tools.map((tool: { name: string }) => tool.name)).not.toContain('partners_totals');
  });
});

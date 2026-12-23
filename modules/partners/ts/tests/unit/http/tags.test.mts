// The twin routes of tags: the row editor and the Manage tags dialog.
import { users } from '@launchwrighthq/auth';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { Jar, tokenOf } from '../../support/app.mts';
import { type IntegrationsApp, integrationsApp, PARTNER_HOST, TENANT } from '../../support/integrations-app.mts';

let t: IntegrationsApp;
let jar: Jar;
let partner: PartnerRow;
beforeEach(async () => {
  t = await integrationsApp();
  ({ jar, partner } = await t.owner());
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string, json?: unknown, method?: string) =>
  t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

describe('PUT /v1/partner-console/tags/rows', () => {
  it('sets the tags of an integration and the dialog counts them per kind', async () => {
    const { integration } = await (await kind('/integrations', { type: 'test', name: 'Sink', allLinks: true })).json();
    const set = await (await kind('/tags/rows', { kind: 'integrations', rowId: integration.id, names: ['Ads', 'ads', 'Q4'] }, 'PUT')).json();
    expect(set.rows.map((r: { name: string }) => r.name)).toEqual(['Ads', 'Q4']);
    const list = await (await kind('/tags')).json();
    expect(list.rows).toMatchObject([
      { name: 'Ads', counts: { links: 0, integrations: 1, campaigns: 0 } },
      { name: 'Q4', counts: { links: 0, integrations: 1, campaigns: 0 } },
    ]);
  });

  it('answers 404 to a campaign row that the partner lacks', async () => {
    const res = await kind('/tags/rows', { kind: 'campaigns', rowId: crypto.randomUUID(), names: ['x'] }, 'PUT');
    expect([res.status, (await res.json()).error.code]).toEqual([404, 'partners.tag.row']);
  });
});

describe('DELETE /v1/partner-console/tags/:id', () => {
  it('deletes a tag from every row', async () => {
    const tag = await (await kind('/tags', { name: 'Old' })).json();
    expect(await (await kind(`/tags/${tag.id}`, undefined, 'DELETE')).json()).toEqual({ removed: { links: 0, integrations: 0, campaigns: 0 } });
    expect((await (await kind('/tags')).json()).rows).toEqual([]);
  });
});

describe('a member with campaign leaves only', () => {
  it('lists the tags with campaigns.read and makes one with campaigns.write', async () => {
    await t.operator(['partners.read']);
    const userId = (await t.db.select().from(users)).find((u) => u.id !== partner.ownerId)?.id ?? '';
    await t.app.get(PARTNER_MEMBERS).add(partner, { account: userId, permissions: ['campaigns.read', 'campaigns.write'] }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held: new Set(['campaigns.read', 'campaigns.write']) });
    jar = new Jar();
    await t.call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId)).url) }, jar });
    expect((await kind('/tags', { name: 'Winter' })).status).toBe(200);
    expect((await (await kind('/tags')).json()).rows.map((r: { name: string }) => r.name)).toEqual(['Winter']);
  });
});

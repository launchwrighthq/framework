// The twin routes of tags: the row editor and the Manage tags dialog.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Jar } from '../../support/app.mts';
import { type IntegrationsApp, integrationsApp, PARTNER_HOST } from '../../support/integrations-app.mts';

let t: IntegrationsApp;
let jar: Jar;
beforeEach(async () => {
  t = await integrationsApp();
  ({ jar } = await t.owner());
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

  it('answers 400 to a campaign row while campaigns are not built', async () => {
    const res = await kind('/tags/rows', { kind: 'campaigns', rowId: crypto.randomUUID(), names: ['x'] }, 'PUT');
    expect([res.status, (await res.json()).error.code]).toEqual([400, 'partners.tag.kind']);
  });
});

describe('DELETE /v1/partner-console/tags/:id', () => {
  it('deletes a tag from every row', async () => {
    const tag = await (await kind('/tags', { name: 'Old' })).json();
    expect(await (await kind(`/tags/${tag.id}`, undefined, 'DELETE')).json()).toEqual({ removed: { links: 0, integrations: 0, campaigns: 0 } });
    expect((await (await kind('/tags')).json()).rows).toEqual([]);
  });
});

// The twin routes of the Domains page and the link dialog, on the fake domains driver.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Jar } from '../../support/app.mts';
import { type DomainsApp, domainsApp, PARTNER_HOST } from '../../support/domains-app.mts';

let t: DomainsApp;
let jar: Jar;
beforeEach(async () => {
  t = await domainsApp();
  ({ jar } = await t.owner());
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string, json?: unknown, method?: string) =>
  t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

describe('POST /v1/partner-console/domains', () => {
  it('adds a hostname that the page lists with its CNAME target and the cap', async () => {
    const added = await (await kind('/domains', { hostname: 'go.partner.test' })).json();
    expect(added).toMatchObject({ hostname: 'go.partner.test', state: 'pending_cname', cnameTarget: 'cname.domains.test', removable: true });
    const page = await (await kind('/domains')).json();
    expect(page).toMatchObject({ enabled: true, cnameTarget: 'cname.domains.test', used: 1, max: 5, rows: [{ id: added.id }] });
  });

  it('refuses the partner console host as a domain', async () => {
    const res = await kind('/domains', { hostname: PARTNER_HOST });
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.domain.reserved']);
  });
});

describe('POST /v1/partner-console/domains/:id/check and DELETE', () => {
  it('walks a domain to live by checks, then removes it', async () => {
    const { id } = await (await kind('/domains', { hostname: 'go.partner.test' })).json();
    await kind(`/domains/${id}/check`, {});
    const live = await (await kind(`/domains/${id}/check`, {})).json();
    expect(live).toMatchObject({ state: 'live', tls: 'active' });
    expect((await (await kind('/domains/options')).json()).rows).toEqual([{ id, hostname: 'go.partner.test', owner: 'yours', live: true }]);
    expect(await (await kind(`/domains/${id}`, undefined, 'DELETE')).json()).toEqual({ removed: true });
    expect(t.driver.held).toEqual([]);
  });
});

describe('GET /v1/console/partners/:slug/domains', () => {
  it('gives the operator the same page as the partner', async () => {
    await kind('/domains', { hostname: 'go.partner.test' });
    const token = await t.operator(['partners.read']);
    expect(await (await t.call('/v1/console/partners/acme/domains', { token })).json()).toEqual(await (await kind('/domains')).json());
  });
});

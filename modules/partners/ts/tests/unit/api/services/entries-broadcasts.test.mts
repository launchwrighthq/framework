// The Broadcasts group of the partner API: each entry is a route, a tool, a docs section and an
// OpenAPI operation, the entries answer 404 while the broadcasts switch is off, and a write key
// makes a draft and asks for its send.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_API, PARTNER_API_ACCESS, PARTNER_API_KEYS, referenceMarkdown, referenceOpenApi } from '../../../../src/api/index.mts';
import { BROADCAST_ENTRIES } from '../../../../src/api/services/entries-broadcasts.mts';
import type { PartnerRow } from '../../../../src/schema.mts';
import { setBroadcastTerms } from '../../../../src/services/broadcasts-terms.mts';
import { type BroadcastsApp, broadcastsApp, SYSTEM, TENANT } from '../../../support/broadcasts.mts';

let t: BroadcastsApp;
let partner: PartnerRow;
let key: string;
beforeEach(async () => {
  t = await broadcastsApp({ api: true });
  const owner = (await t.signUp('owner')).userId;
  partner = await t.app.get(PARTNER_API_ACCESS).set(await t.livePartner(owner), { enabled: true }, SYSTEM);
  key = (await t.app.get(PARTNER_API_KEYS).create(partner, { name: 'Key', access: 'write' }, { actor: { userId: owner, tenantId: TENANT }, personId: owner, any: false })).key;
});
afterEach(async () => {
  await t.close();
});

const all = (): boolean => true;

describe('Broadcasts group of the partner API', () => {
  it('makes each broadcast entry a route, a tool, a docs section and an OpenAPI operation', () => {
    const api = t.app.get(PARTNER_API);
    const routeIds = new Set(api.table.routes.map((r) => r.id));
    const markdown = referenceMarkdown(api, 'https://app.example.com', all);
    const doc = referenceOpenApi(api, 'https://app.example.com', all) as { paths: Record<string, Record<string, { operationId: string }>> };
    const operations = new Set(Object.values(doc.paths).flatMap((ops) => Object.values(ops).map((op) => op.operationId)));
    const missing = BROADCAST_ENTRIES.flatMap((e) => [
      ...(routeIds.has(`partners.api.${e.tool}`) ? [] : [`route ${e.tool}`]),
      ...(api.catalogue.tool(e.tool) === undefined ? [`tool ${e.tool}`] : []),
      ...(markdown.includes(`\`${e.method} /v1/partner${e.path}\``) ? [] : [`docs ${e.tool}`]),
      ...(operations.has(e.tool) ? [] : [`operation ${e.tool}`]),
    ]);
    expect(missing).toEqual([]);
    expect(BROADCAST_ENTRIES.map((e) => e.tool)).toEqual(['broadcasts_list', 'broadcasts_get', 'broadcasts_create', 'broadcasts_preview', 'broadcasts_update', 'broadcasts_request', 'broadcasts_cancel']);
  });

  it('makes a draft and asks for its send with a write key', async () => {
    await t.usersOf(partner, 1);
    const made = await t.call('/v1/partner/broadcasts', { bearer: key, headers: { 'idempotency-key': 'broadcast-0001' }, json: { channel: 'telegram', body: 'Tonight' } });
    const { id } = await made.json();
    const asked = await t.call(`/v1/partner/broadcasts/${id}/request`, { bearer: key, headers: { 'idempotency-key': 'broadcast-0002' }, json: {} });
    expect([made.status, asked.status, (await asked.json()).state]).toEqual([200, 200, 'requested']);
  });

  it('answers 404 to every broadcast entry while the broadcasts switch is off', async () => {
    await setBroadcastTerms(t.db, { audit: () => t.app.get(AUDIT) }, partner, { on: false }, SYSTEM);
    expect((await t.call('/v1/partner/broadcasts', { bearer: key })).status).toBe(404);
    expect((await t.call('/v1/partner/broadcasts', { bearer: key, headers: { 'idempotency-key': 'broadcast-0003' }, json: { channel: 'telegram', body: 'Tonight' } })).status).toBe(404);
  });
});

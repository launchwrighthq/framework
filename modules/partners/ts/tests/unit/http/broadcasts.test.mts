// The Broadcasts twin routes: one handler for the partner and the operator, 404 to the partner only
// while the broadcasts switch is off, an operator who reads and never writes, and composer options
// that hold only the links and the bots of the partner.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { BROADCAST_ART, PARTNER_BROADCAST_ART, storageBroadcastArt } from '../../../src/services/broadcasts-art.mts';
import { setBroadcastTerms } from '../../../src/services/broadcasts-terms.mts';
import type { Jar } from '../../support/app.mts';
import { type BroadcastsApp, broadcastsApp, PARTNER_HOST, SYSTEM } from '../../support/broadcasts.mts';

let t: BroadcastsApp;
let partner: PartnerRow;
let jar: Jar;
let operatorToken: string;
beforeEach(async () => {
  t = await broadcastsApp();
  const owner = (await t.signUp('owner')).userId;
  partner = await t.livePartner(owner);
  jar = await t.session(owner);
  const operator = await t.signUp('operator');
  await t.grant(operator.userId, ['partners.read']);
  operatorToken = operator.token;
});
afterEach(async () => {
  await t.close();
});

const asPartner = (path: string, json?: unknown) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}) });
const asOperator = (path: string, json?: unknown) => t.call(`/v1/console/partners/acme${path}`, { token: operatorToken, ...(json !== undefined ? { json } : {}) });

describe('Broadcasts twin routes', () => {
  it('gives the partner and the operator the same list', async () => {
    await t.usersOf(partner, 1);
    expect((await asPartner('/broadcasts', { channel: 'telegram', body: 'Tonight' })).status).toBe(200);
    const mine = await (await asPartner('/broadcasts')).json();
    const theirs = await (await asOperator('/broadcasts')).json();
    expect(mine.rows.map((r: { draft: { body: string } }) => r.draft.body)).toEqual(['Tonight']);
    expect(theirs).toEqual(mine);
  });

  it('answers 404 to the partner only while the broadcasts switch is off', async () => {
    await setBroadcastTerms(t.db, { audit: () => t.app.get(AUDIT) }, partner, { on: false }, SYSTEM);
    expect((await asPartner('/broadcasts')).status).toBe(404);
    expect((await asPartner('/broadcasts', { channel: 'telegram', body: 'Tonight' })).status).toBe(404);
    expect((await asOperator('/broadcasts')).status).toBe(200);
  });

  it('refuses a write of the operator for the partner', async () => {
    const res = await asOperator('/broadcasts', { channel: 'telegram', body: 'Tonight' });
    expect([res.status, (await res.json()).error.code]).toEqual([403, 'partners.twin.read_only']);
  });

  it('lists only the links and the bots of the partner in the composer options', async () => {
    const own = await t.usersOf(partner, 1);
    const bot = await t.botOf(partner, own.userIds);
    const rival = await t.livePartner((await t.signUp('rival')).userId, 'rival');
    await t.botOf(rival, (await t.usersOf(rival, 1)).userIds);
    const options = await (await asPartner('/broadcasts/options')).json();
    expect([options.links.map((l: { id: string }) => l.id), options.bots.map((b: { id: string }) => b.id)]).toEqual([[own.linkId], [bot.id]]);
    expect(options.criteria.map((c: { key: string }) => c.key)).toEqual(['locales', 'lastSeen']);
    expect(options.quota).toEqual({ perDay: 2, used: 0 });
  });

  it('previews the words of a draft with the live count', async () => {
    await t.usersOf(partner, 2);
    const res = await asPartner('/broadcasts/preview', { channel: 'telegram', body: 'Tonight', button: { label: 'Open', url: 'https://example.com/a' } });
    expect(await res.json()).toEqual({ channel: 'telegram', fallback: 'en', messages: { en: { text: 'Tonight', button: { label: 'Open', url: 'https://example.com/a' } } }, count: 2 });
  });
});

describe('POST /v1/partner-console/broadcasts/art', () => {
  it('refuses an upload while the app keeps no uploads', async () => {
    const res = await asPartner('/broadcasts/art', { contentType: 'image/png', bytes: 1000 });
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.broadcast.no_storage']);
  });

  it('gives an upload address and the public address of the picture under the partner prefix', async () => {
    t.app.instance(PARTNER_BROADCAST_ART, storageBroadcastArt({ presign: async (key) => `https://storage.example.com/${key}?signed=1` }, { publicBase: 'https://cdn.example.com/' }));
    const out = await (await asPartner('/broadcasts/art', { contentType: 'image/png', bytes: 1000 })).json();
    expect(out.url).toMatch(new RegExp(`^https://cdn\\.example\\.com/partners/${partner.id}/broadcast-art/[0-9a-f-]+\\.png$`));
    expect(out.uploadUrl).toBe(`${out.url.replace('https://cdn.example.com/', 'https://storage.example.com/')}?signed=1`);
  });

  it('refuses a file of another type and a picture over 5 MB', async () => {
    t.app.instance(PARTNER_BROADCAST_ART, storageBroadcastArt({ presign: async () => 'https://storage.example.com/x' }, { publicBase: 'https://cdn.example.com' }));
    const gif = await asPartner('/broadcasts/art', { contentType: 'image/gif', bytes: 1000 });
    expect([gif.status, (await gif.json()).error.code]).toEqual([400, 'partners.broadcast.art_type']);
    const big = await asPartner('/broadcasts/art', { contentType: 'image/jpeg', bytes: BROADCAST_ART.maxBytes + 1 });
    expect([big.status, (await big.json()).error.code]).toEqual([400, 'partners.broadcast.art_size']);
  });
});

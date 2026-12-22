// The addresses of a link by its kind, on the list, the link read and the link page: a landing link
// gives its landing page and a bot link the bot of the partner.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LinkRow, partnerBots, type PartnerBotRow, type PartnerRow } from '../../../src/schema.mts';
import { PARTNER_BOT_LINKS } from '../../../src/services/bots-setup.mts';
import { PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { actorOf, type Jar, type LandingsApp, landingsApp, PARTNER_HOST, TENANT } from '../../support/landings.mts';

let t: LandingsApp;
let partner: PartnerRow;
let jar: Jar;

beforeEach(async () => {
  t = await landingsApp();
  const owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  jar = await t.session(owner.userId);
});
afterEach(async () => {
  await t.close();
});

const read = async (path: string) => (await t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar })).json();

/** The addresses of a link on each of the three reads. */
async function facesOf(link: LinkRow): Promise<unknown[]> {
  const [list, one, page] = await Promise.all([read('/links'), read(`/links/${link.id}`), read(`/links/${link.id}/page`)]);
  return [list.rows.find((r: { id: string }) => r.id === link.id).faces, one.faces, page.link.faces];
}

async function botLink(patch: { state: string; username: string | null }): Promise<LinkRow> {
  const [bot] = await t.db.insert(partnerBots).values({ tenantId: TENANT, partnerId: partner.id, name: 'Night bot', suggestedUsername: 'night_bot', createdBy: partner.ownerId, ...patch }).returning();
  return t.app.get(PARTNER_BOT_LINKS).create(partner, bot as PartnerBotRow, { name: 'Bot', asDefault: true }, actorOf(partner.ownerId));
}

describe('the addresses of a link', () => {
  it('are the landing page for a landing link', async () => {
    const landing = await t.liveLanding(partner, ['a']);
    const link = await t.app.get(PARTNER_LINKS).create(partner, { name: 'Page', kind: 'landing' }, actorOf(partner.ownerId));
    expect(await facesOf(link)).toEqual([[], [], []]);
    const placement = await t.app.get(PARTNER_PLACEMENTS).save(partner, link, { variants: [{ landingId: landing.id, variant: 'a', weight: 100 }] }, actorOf(partner.ownerId));
    const faces = [{ kind: 'landing', url: expect.stringMatching(new RegExp(`^https://[^/]+/l/${placement.slug}$`)) }];
    expect(await facesOf(link)).toEqual([faces, faces, faces]);
    expect((await read(`/links/${link.id}/page`)).strip.landsOn).toEqual({ label: 'Landing page', title: 'Night Shift', position: null });
  });

  it('are the bot of the partner for a bot link', async () => {
    const link = await botLink({ state: 'active', username: 'night_bot' });
    const faces = [
      { kind: 'miniapp', url: `https://t.me/night_bot?startapp=${link.token}` },
      { kind: 'bot', url: `https://t.me/night_bot?start=${link.token}` },
      { kind: 'botBare', url: 'https://t.me/night_bot' },
    ];
    expect(await facesOf(link)).toEqual([faces, faces, faces]);
    expect((await read(`/links/${link.id}/page`)).strip.landsOn).toEqual({ label: 'Bot', title: '@night_bot', position: null });
  });

  it('are none for the link of a bot that is not live', async () => {
    expect(await facesOf(await botLink({ state: 'suspended', username: 'night_bot' }))).toEqual([[], [], []]);
  });
});

// A partner copies the address of a link into an ad network. The network fills in its click id and
// its campaign source, a reader clicks the ad, signs up and pays, and the tracker of the partner
// gets one payment with both values. The click arrives on the web and in the Mini App.
import { copiedAddress, type LinkFace, partners } from '@launchwrighthq/partners';
import { claims } from '@launchwrighthq/referrals/schema';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postbackSink, sendDue } from '../support/integrations-seed.mts';
import { type Journey, type Person, startJourney } from '../support/journey.mts';

const SOURCE = 'northwind_ads';
const PRICE = 999;
const TRACKER = 'https://track.example.com/pb?click={click_id}';

const sink = postbackSink();
let j: Journey;
let partnerId: string;
let faces: LinkFace[];
let params: Parameters<typeof copiedAddress>[1];

beforeAll(async () => {
  j = await startJourney({ extra: [sink.provider] });
  const session = await j.openPartner(await j.signUp('ad-owner'), 'ads', { model: 'share', shareBp: 2_000, currency: 'USD' });
  partnerId = (await j.partnerOf(session)).id;
  // A postback sends a payment only while the partner may see payments. No page has this switch yet.
  await j.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partnerId));
  const link = await j.partner('/links', session, {
    json: { name: 'Ad campaign', params: [{ name: 'click_id', enabled: true, required: true }, { name: 'utm_source', enabled: true, required: false }] },
  });
  ({ faces, params } = link);
  const postback = { method: 'GET', url: TRACKER, allEvents: false, events: ['user.paid'], params: [{ name: 'source', source: 'param', param: 'utm_source' }] };
  await j.partner('/integrations', session, { json: { type: 'postbacks', name: 'Tracker', allLinks: true, postbacks: [postback] } });
});
afterAll(async () => j?.app.shutdown());

/** The address of a face as the ad network opens it: each placeholder holds the value of this click. */
function clicked(kind: LinkFace['kind'], click: string): string {
  const face = faces.find((f) => f.kind === kind);
  if (face === undefined) throw new Error(`the link has no ${kind} address`);
  return copiedAddress(face, params).replace('{click_id}', click).replace('{utm_source}', SOURCE);
}

/** The query of each request that the tracker got for the payment of `person`. */
async function trackerCalls(person: Person): Promise<Array<Record<string, string>>> {
  const before = sink.calls.length;
  await j.buy(person, PRICE);
  await sendDue(j.app, partnerId);
  return sink.calls.slice(before).map((c) => Object.fromEntries(new URL(c.url).searchParams));
}

describe('a click on an ad with the copied address of a link', () => {
  it('sends the click id and the source of a web click with the payment to the tracker', async () => {
    const { browser } = await j.open(clicked('web', 'web-7001'));
    const reader = await j.signUp('ad-web-reader', browser);
    expect(await trackerCalls(reader)).toEqual([{ click: 'web-7001', source: SOURCE }]);
  });

  it('sends the click id and the source of a Mini App click with the payment to the tracker', async () => {
    const reader = await j.openTelegram(clicked('miniapp', 'tg-7002'), 91_001, 'Ad reader');
    expect(await trackerCalls(reader)).toEqual([{ click: 'tg-7002', source: SOURCE }]);
  });

  it('marks the claim of a click that brings no click id', async () => {
    const web = faces.find((f) => f.kind === 'web') as LinkFace;
    const { browser } = await j.open(web.url);
    const { userId } = await j.signUp('ad-bare-reader', browser);
    const [claim] = await j.db.select({ clickId: claims.clickId, missing: claims.paramsMissing }).from(claims).where(eq(claims.inviteeId, userId));
    expect(claim).toEqual({ clickId: null, missing: ['click_id'] });
  });
});

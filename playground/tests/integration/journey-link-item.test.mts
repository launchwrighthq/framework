// A partner makes a link to one episode at a second. A reader who opens the address on the web or in
// Telegram lands on that episode, and the sign-up counts for the link.
import { facts } from '@launchwrighthq/partners';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { targetHref } from '../../apps/client/src/arrival.mts';
import { type Journey, startJourney } from '../support/journey.mts';

const TARGET = { kind: 'podcast_episode', key: 'ep-2', position: 90 };
const PAGE = { base: '', segments: { en: 'en' }, locale: 'en' };

let j: Journey;
let link: { id: string; faces: Array<{ kind: string; url: string }> };
beforeAll(async () => {
  j = await startJourney();
  const session = await j.openPartner(await j.signUp('item-owner'), 'items', { model: 'share', shareBp: 2_000, currency: 'USD' });
  link = await j.partner('/links', session, { json: { name: 'Episode 2', target: TARGET } });
});
afterAll(async () => j?.app.shutdown());

const address = (kind: string): string => link.faces.find((f) => f.kind === kind)?.url ?? '';

/** The links of the sign-up facts of a user. */
const registeredThrough = async (userId: string): Promise<Array<string | null>> =>
  (await j.db.select({ linkId: facts.linkId }).from(facts).where(and(eq(facts.userId, userId), eq(facts.kind, 'user.registered')))).map((f) => f.linkId);

describe('a link to one episode', () => {
  it('opens the episode on the web and counts the sign-up for the link', async () => {
    const { target, browser } = await j.open(address('web'));
    expect(target).toEqual(TARGET);
    expect(target && targetHref(target, PAGE)).toBe('/en/discover?q=ep-2');
    const reader = await j.signUp('item-web-reader', browser);
    expect(await registeredThrough(reader.userId)).toEqual([link.id]);
  });

  it('opens the episode in Telegram and counts the sign-up for the link', async () => {
    const reader = await j.openTelegram(address('miniapp'), 91_101, 'Item reader');
    expect(reader.target).toEqual(TARGET);
    expect(await registeredThrough(reader.userId)).toEqual([link.id]);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { PARTNER_BUILDER_RUNS } from '../../../src/services/builder-runs.mts';
import { PARTNER_LANDINGS } from '../../../src/services/landings-provider.mts';
import { GENERIC_TEMPLATE } from '../../../src/services/templates-generic.mts';
import { actorOf, type BuilderApp, builderApp, runQueued, SUBJECT, TENANT } from '../../support/builder.mts';

let t: BuilderApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const beats = (tag: string) => [1, 2, 3].map((n) => ({ title: `${tag} beat ${n}`, line: `${tag} line ${n}` }));

/** The generic template has three beats, so the model answers with three. */
function scriptThreeBeats(app: BuilderApp): void {
  app.model.push('moments', {
    reply: 'Three beats.',
    beats: [1, 2, 3].map((number) => ({ number, summary: `Beat ${number}` })),
    moments: [
      { part: 1, at: 30, beat: 1, reason: 'The call.' },
      { part: 1, at: 95, beat: 2, reason: 'The silence.' },
      { part: 2, at: 12, beat: 3, reason: 'The key.' },
    ],
  });
  app.model.push('words', { reply: 'Hooks.', hooks: [0, 1, 2].map((i) => [`Hook ${i} tonight`, `Listen to hook ${i}`]), beats: beats('en') });
  app.model.push('translate', { locales: [{ locale: 'de', hook: ['Haken heute', 'Hör zu'], beats: beats('de') }] });
}

let seq = 0;

async function buildOnGeneric(app: BuilderApp, partner: PartnerRow): Promise<string> {
  const builder = app.builder();
  const actor = actorOf(partner);
  const build = await builder.create(partner, { subject: SUBJECT, template: GENERIC_TEMPLATE }, actor, app.now());
  const step = async (kind: string) => {
    await app.app.get(PARTNER_BUILDER_RUNS).start(partner, build.id, { kind, key: `${kind}-generic-${(seq += 1)}` }, actor);
    await runQueued(app, build.id);
  };
  await step('moments');
  await builder.update(partner, build.id, { step: 'cuts' }, actor);
  await step('cut');
  await builder.update(partner, build.id, { step: 'words' }, actor);
  await step('words');
  await step('translate');
  await builder.update(partner, build.id, { step: 'variants' }, actor);
  return build.id;
}

describe('landingsPort', () => {
  it('publishes a private build as the live page of the generic template', async () => {
    t = await builderApp({ landings: 'service' });
    const partner = await t.builderPartner();
    scriptThreeBeats(t);
    const buildId = await buildOnGeneric(t, partner);
    const out = await t.builder().publish(partner, buildId, 'private', actorOf(partner), t.now());
    const landing = await t.app.get(PARTNER_LANDINGS).get(TENANT, out.landingId);
    const page = landing.livePage as { variants: Array<{ hero: Record<string, { still: string | null }>; beats: unknown[]; words: Record<string, unknown> }> };
    expect([out.state, landing.liveGeneration, page.variants[0]?.hero['']?.still, page.variants[0]?.beats.length, Object.keys(page.variants[0]?.words ?? {}).sort()]).toEqual([
      'live',
      1,
      'cuts/test.still/1-30.png',
      3,
      ['de', 'en'],
    ]);
  });

  it('opens a landing request for a public build', async () => {
    t = await builderApp({ landings: 'service' });
    const partner = await t.builderPartner();
    scriptThreeBeats(t);
    const buildId = await buildOnGeneric(t, partner);
    const out = await t.builder().publish(partner, buildId, 'public', actorOf(partner), t.now());
    const landing = await t.app.get(PARTNER_LANDINGS).get(TENANT, out.landingId);
    expect([out.state, landing.askedFor, out.requestId === landing.requestId, landing.liveGeneration]).toEqual(['draft', 'public', true, null]);
  });
});

import { AUDIT } from '@launchwrighthq/audit';
import { asTenant, currentTenant } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { builderRunJob } from '../../../src/jobs/builder.job.mts';
import { landingBuildRuns, landingFiles, type PartnerRow, partners } from '../../../src/schema.mts';
import { BUILDER_ASSETS } from '../../../src/services/builder-ports.mts';
import { PARTNER_BUILDER_RUNS, RUN_LEASE_MS } from '../../../src/services/builder-runs.mts';
import { setLandingAccess } from '../../../src/services/landing-access.mts';
import { actorOf, ASSETS, type BuilderApp, builderApp, CALL_USD, CLIP_CARD, runQueued, SUBJECT, TENANT } from '../../support/builder.mts';

let t: BuilderApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const COST_MICROS = Math.round(CALL_USD * 1_000_000);
const runs = (app: BuilderApp) => app.app.get(PARTNER_BUILDER_RUNS);

async function newBuild(app: BuilderApp, partner: PartnerRow) {
  return app.builder().create(partner, { subject: SUBJECT, template: CLIP_CARD.name }, actorOf(partner), app.now());
}

let seq = 0;

/** Starts a run with a new key and runs its job. */
async function run(app: BuilderApp, partner: PartnerRow, buildId: string, kind: string, extra: { face?: string; locales?: string[] } = {}) {
  const row = await runs(app).start(partner, buildId, { kind, key: `${kind}-${extra.face ?? 'a'}-key-${(seq += 1)}`, ...extra }, actorOf(partner));
  await runQueued(app, buildId);
  return row;
}

describe('BuilderService', () => {
  it('builds a landing from the target to a private publish', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    expect(build.step).toBe('moments');
    await run(t, partner, build.id, 'moments');
    const proposed = (await t.builder().read(partner, build.id)).build;
    expect(proposed.selection).toEqual({ kept: ['1-30', '2-12'], hero: '1-30', beats: {}, nudges: {} });
    await t.builder().update(partner, build.id, { step: 'cuts' }, actorOf(partner));
    await run(t, partner, build.id, 'cut');
    await t.builder().update(partner, build.id, { step: 'words' }, actorOf(partner));
    await run(t, partner, build.id, 'words');
    await run(t, partner, build.id, 'translate');
    await t.builder().update(partner, build.id, { step: 'variants', variants: [{ id: 'a', media: 'clip' }, { id: 'b', media: 'still' }] }, actorOf(partner));
    await run(t, partner, build.id, 'words', { face: 'b' });
    await run(t, partner, build.id, 'translate', { face: 'b' });
    const ready = await t.builder().read(partner, build.id);
    expect(ready.gaps).toEqual([]);
    const out = await t.builder().publish(partner, build.id, 'private', actorOf(partner), t.now());
    expect(out).toEqual({ landingId: build.landingId, generation: 1, state: 'live', requestId: null });
    const sent = t.landings.published[0];
    expect(sent?.content.moments.map((m) => [m.id, m.role, m.files['']])).toEqual([
      ['1-30', 'hero', { still: 'cuts/test.still/1-30.png', loop: 'cuts/test.loop/1-30.mp4' }],
      ['1-30', 'beat', { still: 'cuts/test.still/1-30.png', loop: 'cuts/test.loop/1-30.mp4' }],
      ['2-12', 'beat', { still: 'cuts/test.still/2-12.png', loop: 'cuts/test.loop/2-12.mp4' }],
    ]);
    expect(sent?.content.variants.map((v) => [v.id, v.media, Object.keys(v.words).sort()])).toEqual([
      ['a', 'clip', ['de', 'en']],
      ['b', 'still', ['de', 'en']],
    ]);
    const rows = await t.db.select().from(landingBuildRuns).where(eq(landingBuildRuns.buildId, build.id));
    expect(rows.map((r) => [r.kind, r.status, r.usesRun, r.costMicros]).sort()).toEqual(
      [
        ['cut', 'done', true, 0],
        ['moments', 'done', true, COST_MICROS],
        ['translate', 'done', true, COST_MICROS],
        ['translate', 'done', true, COST_MICROS],
        ['words', 'done', true, COST_MICROS],
        ['words', 'done', true, COST_MICROS],
      ].sort(),
    );
  });

  it('asks the asset source as the tenant of the build', async () => {
    t = await builderApp();
    const app = t;
    const partner = await app.builderPartner();
    const build = await newBuild(app, partner);
    const seen: Array<string | undefined> = [];
    app.app.instance(BUILDER_ASSETS, async () => (seen.push(currentTenant()), ASSETS));
    await asTenant(partner.id, () => run(app, partner, build.id, 'moments'));
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([TENANT]));
  });

  it('answers a second publish with the first outcome', async () => {
    t = await builderApp({ options: { locales: ['en'] } });
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    await run(t, partner, build.id, 'moments');
    await t.builder().update(partner, build.id, { step: 'cuts' }, actorOf(partner));
    await run(t, partner, build.id, 'cut');
    await t.builder().update(partner, build.id, { step: 'words' }, actorOf(partner));
    await run(t, partner, build.id, 'words');
    const first = await t.builder().publish(partner, build.id, 'public', actorOf(partner), t.now());
    const second = await t.builder().publish(partner, build.id, 'public', actorOf(partner), t.now());
    expect([second, t.landings.published.length, first.state]).toEqual([first, 1, 'draft']);
  });

  it('refuses a step whose moments lack a cut', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    await run(t, partner, build.id, 'moments');
    await t.builder().update(partner, build.id, { step: 'cuts' }, actorOf(partner));
    await expect(t.builder().update(partner, build.id, { step: 'words' }, actorOf(partner))).rejects.toMatchObject({ status: 409, code: 'partners.builder.wrong_step' });
  });

  it('drops the cuts of a moment that the partner moves', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    await run(t, partner, build.id, 'moments');
    await t.builder().update(partner, build.id, { step: 'cuts' }, actorOf(partner));
    await run(t, partner, build.id, 'cut');
    await t.builder().update(partner, build.id, { selection: { kept: ['1-30', '2-12'], hero: '1-30', beats: {}, nudges: { '2-12': 2 } } }, actorOf(partner));
    const files = await t.db.select().from(landingFiles).where(eq(landingFiles.buildId, build.id));
    expect([...new Set(files.map((f) => f.moment))]).toEqual(['1-30']);
  });
});

describe('BuilderService quotas', () => {
  it('refuses a generation past the day and takes one the next day', async () => {
    const clock = fakeClock('2026-12-14T10:00:00Z');
    t = await builderApp({ clock });
    const partner = await t.builderPartner();
    await t.db.update(partners).set({ landingGenerationsPerDay: 1 }).where(eq(partners.id, partner.id));
    const capped = { ...partner, landingGenerationsPerDay: 1 };
    await newBuild(t, capped);
    await expect(newBuild(t, capped)).rejects.toMatchObject({ status: 429, code: 'partners.builder.generation_cap', context: expect.objectContaining({ resetsAt: '2026-12-15T00:00:00.000Z' }) });
    await clock.advance(14 * 3_600_000);
    expect((await newBuild(t, capped)).generation).toBe(1);
  });

  it('refuses a run past the runs of a generation', async () => {
    t = await builderApp({ options: { runsPerGeneration: 2 } });
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    await run(t, partner, build.id, 'moments');
    await run(t, partner, build.id, 'moments');
    await expect(runs(t).start(partner, build.id, { kind: 'moments', key: 'moments-third-run' }, actorOf(partner))).rejects.toMatchObject({ status: 429, code: 'partners.builder.run_cap' });
  });

  it('counts no run of the cap for a failed run', async () => {
    t = await builderApp({ options: { runsPerGeneration: 1 } });
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    t.model.push('moments', Object.assign(new Error('provider down'), { kind: 'server' }));
    await run(t, partner, build.id, 'moments');
    await run(t, partner, build.id, 'moments');
    const rows = await runs(t).list(build.id);
    expect(rows.map((r) => [r.status, r.error, r.usesRun])).toEqual([
      ['failed', 'provider', false],
      ['done', null, true],
    ]);
  });
});

describe('BuilderService templates of the landing access', () => {
  it('lists and takes only the templates of the partner', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    await setLandingAccess(t.db, t.app.get(AUDIT), partner, { templates: ['other'] }, [CLIP_CARD.name, 'other'], actorOf(partner), t.now());
    expect((await t.builder().status(partner, t.now())).templates).toEqual([]);
    await expect(newBuild(t, partner)).rejects.toMatchObject({ status: 403, code: 'partners.builder.template_denied', context: { template: CLIP_CARD.name, allowed: ['other'] } });
    await setLandingAccess(t.db, t.app.get(AUDIT), partner, { templates: null }, [CLIP_CARD.name], actorOf(partner), t.now());
    expect((await t.builder().status(partner, t.now())).templates.map((x) => x.name)).toContain(CLIP_CARD.name);
    expect((await newBuild(t, partner)).template).toBe(CLIP_CARD.name);
  });
});

describe('BuilderRunService.sweep', () => {
  it('fails a running run whose lease ended, and a late end of it writes nothing', async () => {
    const clock = fakeClock('2026-12-14T10:00:00Z');
    t = await builderApp({ clock });
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    const row = await runs(t).start(partner, build.id, { kind: 'moments', key: 'moments-sweep-key' }, actorOf(partner));
    await t.db.update(landingBuildRuns).set({ status: 'running', startedAt: clock.date() }).where(eq(landingBuildRuns.id, row.id));
    await clock.advance(RUN_LEASE_MS - 1);
    expect(await runs(t).sweep()).toEqual([]);
    await clock.advance(2);
    expect(await runs(t).sweep()).toEqual([row.id]);
    await runs(t).execute(row.id);
    const [swept] = await runs(t).list(build.id);
    expect([swept?.status, swept?.error, swept?.usesRun, t.model.calls.length]).toEqual(['failed', 'worker_lost', false, 0]);
  });
});

describe('BuilderService with the llm module off', () => {
  it('reports the builder off and refuses a new landing', async () => {
    t = await builderApp({ model: false });
    const partner = await t.builderPartner();
    expect(await t.builder().status(partner, t.now())).toMatchObject({ on: false, reason: 'llm', generations: null, templates: [] });
    await expect(newBuild(t, partner)).rejects.toMatchObject({ status: 403, code: 'partners.builder.off', context: expect.objectContaining({ reason: 'llm' }) });
  });

  it('refuses a model run of an earlier build', async () => {
    t = await builderApp({ model: false });
    const partner = await t.builderPartner();
    await expect(runs(t).start(partner, '00000000-0000-4000-8000-000000000000', { kind: 'moments', key: 'moments-off-run' }, actorOf(partner))).rejects.toMatchObject({
      status: 403,
      code: 'partners.builder.off',
    });
  });
});

describe('BuilderRunService retries', () => {
  it('gives the first run to a second start with its key', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    const start = { kind: 'moments', key: 'moments-retry-key' };
    const first = await runs(t).start(partner, build.id, start, actorOf(partner));
    const second = await runs(t).start(partner, build.id, start, actorOf(partner));
    expect([second.id, (await runs(t).list(build.id)).length]).toEqual([first.id, 1]);
  });

  it('keeps the cost of one call when the job of a run runs twice', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    const row = await runs(t).start(partner, build.id, { kind: 'moments', key: 'moments-twice-key' }, actorOf(partner));
    const ctx = { tenantId: TENANT, id: 'job-1', container: t.app } as unknown as Parameters<typeof builderRunJob.handle>[1];
    await builderRunJob.handle({ runId: row.id }, ctx);
    await builderRunJob.handle({ runId: row.id }, ctx);
    const [done] = await runs(t).list(build.id);
    expect([done?.status, done?.costMicros, done?.inputTokens, t.model.calls.length]).toEqual(['done', COST_MICROS, 1000, 1]);
  });

  it('asks the model again once with the problems of a broken answer', async () => {
    t = await builderApp();
    const partner = await t.builderPartner();
    const build = await newBuild(t, partner);
    t.model.push('moments', { reply: 'x', beats: [], moments: [{ part: 9, at: 1, beat: 1, reason: 'outside' }] });
    await run(t, partner, build.id, 'moments');
    const [done] = await runs(t).list(build.id);
    expect([done?.status, done?.costMicros, t.model.calls[1]?.ask.messages.at(-1)?.content]).toEqual(['done', 2 * COST_MICROS, expect.stringContaining('part 9 at 1 is outside the item')]);
  });
});

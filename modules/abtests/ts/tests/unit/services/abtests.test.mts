import { randomUUID } from 'node:crypto';
import { DB } from '@launchwrighthq/db';
import { pickWeighted } from '@launchwrighthq/config';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ABTESTS, type AbtestService, type Subject, wilson } from '../../../src/index.mts';
import { insertAbtestEvents } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let abtests: AbtestService;
let clock: FakeClock;

beforeEach(async () => {
  clock = fakeClock('2026-11-13T10:00:00Z');
  t = await testApp({ clock });
  abtests = t.app.get(ABTESTS);
});
afterEach(async () => {
  await t.close();
});

const visitor = (): Subject => ({ tenantId: TENANT, visitorId: randomUUID() });
const on = (weights: Record<string, number>) => abtests.writeSplit('home.hero', { enabled: true, weights }, 'admin:ann', 'start the test');

async function rows(): Promise<Array<{ kind: string; group_name: string; action: string | null }>> {
  const r = (await t.app.get(DB).execute(sql`select kind, group_name, action from abtests_events order by at, kind`)) as unknown as { rows: Array<{ kind: string; group_name: string; action: string | null }> };
  return r.rows;
}

describe('AbtestService', () => {
  it('serves the control while a test is off and the weighted hash of the subject when it is on', async () => {
    const s = visitor();
    expect(abtests.groupFor('home.hero', 'v1')).toBe('plain');
    expect((await abtests.launch(s)).groups).toEqual({});
    await on({ plain: 30, bold: 70 });
    const want = pickWeighted([{ g: 'plain', weight: 30 }, { g: 'bold', weight: 70 }], 'home.hero:v1').g;
    expect(abtests.groupFor('home.hero', 'v1')).toBe(want);
    await on({ plain: 0, bold: 100 });
    const launch = await abtests.launch(s);
    expect(launch.groups).toEqual({ 'home.hero': 'bold' });
    expect(Object.keys(launch.proofs).sort()).toEqual(['home.hero', 'pricing.page']);
    expect(abtests.proven('home.hero', 'visitorId' in s ? s.visitorId : '', 'bold', launch.proofs['home.hero'])).toBe(true);
    expect(abtests.proven('pricing.page', 'visitorId' in s ? s.visitorId : '', 'a', launch.proofs['pricing.page'])).toBe(true);
  });

  it('refuses an exposure with a wrong proof and saves nothing', async () => {
    await on({ plain: 0, bold: 100 });
    const s = visitor();
    const { proofs } = await abtests.launch(s);
    await expect(abtests.recordExposure(s, { exposureId: randomUUID(), test: 'home.hero', surface: 'web', group: 'plain', proof: proofs['home.hero'] })).rejects.toMatchObject({
      status: 403,
      code: 'abtests.proof.invalid',
    });
    await expect(abtests.recordExposure(s, { exposureId: randomUUID(), test: 'home.hero', surface: 'web', group: 'bold', proof: visitorProof(proofs['home.hero']) })).rejects.toMatchObject({
      code: 'abtests.proof.invalid',
    });
    expect(await rows()).toEqual([]);
  });

  it('keeps a proven group after a split change, and the first exposure group on the next launch', async () => {
    await on({ plain: 0, bold: 100 });
    const s = visitor();
    const { proofs } = await abtests.launch(s);
    await on({ plain: 100, bold: 0 });
    const id = randomUUID();
    expect(await abtests.recordExposure(s, { exposureId: id, test: 'home.hero', surface: 'web', group: 'bold', proof: proofs['home.hero'] })).toBe('bold');
    expect(await abtests.recordExposure(s, { exposureId: id, test: 'home.hero', surface: 'web', group: 'bold', proof: proofs['home.hero'] })).toBe('bold');
    expect((await abtests.launch(s)).groups['home.hero']).toBe('bold');
    expect(await rows()).toEqual([{ kind: 'exposed', group_name: 'bold', action: null }]);
  });

  it('records an action in the group of its exposure, once, and nothing without an exposure', async () => {
    const s = visitor();
    const id = randomUUID();
    await abtests.recordExposure(s, { exposureId: id, test: 'home.hero', surface: 'miniapp' });
    expect(await abtests.recordAction(s, { exposureId: id, test: 'home.hero', action: 'click', surface: 'miniapp' })).toBe(true);
    expect(await abtests.recordAction(s, { exposureId: id, test: 'home.hero', action: 'click', surface: 'miniapp' })).toBe(true);
    expect(await abtests.recordAction(visitor(), { exposureId: id, test: 'home.hero', action: 'click', surface: 'web' })).toBe(false);
    await expect(abtests.recordAction(s, { exposureId: id, test: 'home.hero', action: 'dance', surface: 'web' })).rejects.toMatchObject({ status: 400, code: 'abtests.action.unknown' });
    await expect(abtests.recordExposure(s, { exposureId: randomUUID(), test: 'home.hero', surface: 'tv' })).rejects.toMatchObject({ code: 'abtests.surface.unknown' });
    expect(await rows()).toEqual([
      { kind: 'action', group_name: 'plain', action: 'click' },
      { kind: 'exposed', group_name: 'plain', action: null },
    ]);
  });

  it('counts people in the group of their first exposure with Wilson and Newcombe intervals', async () => {
    const day = (h: number) => new Date(Date.UTC(2026, 10, 12, h));
    const people = Array.from({ length: 30 }, () => randomUUID());
    const fixture = people.flatMap((visitorId, i) => {
      const groupName = i < 10 ? 'plain' : 'bold';
      const exposureId = randomUUID();
      const clicked = (groupName === 'plain' && i < 2) || (groupName === 'bold' && i < 18);
      return [
        { tenantId: TENANT, visitorId, test: 'home.hero', groupName, exposureId, at: day(1) },
        // A later exposure in the other group counts nowhere.
        { tenantId: TENANT, visitorId, test: 'home.hero', groupName: groupName === 'plain' ? 'bold' : 'plain', at: day(2) },
        ...(clicked ? [{ tenantId: TENANT, visitorId, test: 'home.hero', groupName, exposureId, kind: 'action', action: 'click', at: day(3) }] : []),
      ];
    });
    await insertAbtestEvents(t.app.get(DB), fixture);
    const r = await abtests.results('home.hero', { tenantId: TENANT });
    expect(r.groups).toEqual([
      { group: 'plain', exposed: 10, impressions: 10, actions: { click: 2, close: 0 } },
      { group: 'bold', exposed: 20, impressions: 20, actions: { click: 8, close: 0 } },
    ]);
    const goal = r.goals[0];
    expect(goal?.goal).toBe('clicked');
    expect(goal?.groups.map((g) => [g.group, g.reached, g.rate])).toEqual([
      ['plain', 2, 0.2],
      ['bold', 8, 0.4],
    ]);
    expect(goal?.groups[0]?.interval).toEqual(wilson(2, 10));
    expect(goal?.groups[0]?.difference).toBeNull();
    expect(goal?.groups[1]?.difference?.value).toBeCloseTo(0.2, 10);
  });

  it('writes the split through config with the reason and refuses weights that do not add up to 100', async () => {
    await on({ plain: 40, bold: 60 });
    const audit = (await t.app.get(DB).execute(sql`select key, updated_by, reason from config_audit`)) as unknown as { rows: unknown[] };
    expect(audit.rows).toEqual([{ key: 'abtests.home.hero', updated_by: 'admin:ann', reason: 'start the test' }]);
    await expect(on({ plain: 40, bold: 50 })).rejects.toMatchObject({ status: 400, code: 'abtests.split.invalid' });
    await expect(abtests.writeSplit('home.hero', { enabled: true, weights: { plain: 100 } }, 'admin:ann', 'one group')).rejects.toMatchObject({ code: 'abtests.split.invalid' });
    expect(abtests.split('home.hero')).toEqual({ enabled: true, weights: { plain: 40, bold: 60 } });
  });

  it('prunes the rows older than the kept days', async () => {
    const s = visitor();
    await abtests.recordExposure(s, { exposureId: randomUUID(), test: 'home.hero', surface: 'web' });
    await clock.advance(10 * 86_400_000);
    await abtests.recordExposure(s, { exposureId: randomUUID(), test: 'pricing.page', surface: 'web' });
    expect(await abtests.prune(5)).toBe(1);
    expect(await rows()).toEqual([{ kind: 'exposed', group_name: 'a', action: null }]);
  });
});

/** A proof with its MAC changed in one place. */
function visitorProof(proof: string | undefined): string {
  const [exp, mac = ''] = (proof ?? '').split('.');
  return `${exp}.${mac.startsWith('A') ? `B${mac.slice(1)}` : `A${mac.slice(1)}`}`;
}

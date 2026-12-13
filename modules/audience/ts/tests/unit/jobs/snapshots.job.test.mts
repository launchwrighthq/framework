import { analyticsSnapshots } from '@launchwrighthq/analytics';
import { T1 } from '@launchwrighthq/console/testing';
import { jsonLogger, type PeerJobContext } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RANGES, SNAPSHOT_EVERY_MS, snapshotsJob } from '../../../src/index.mts';
import { type AudienceTest, ago, bootAudience, seedUser } from '../../support/app.mts';

let t: AudienceTest;
let lines: Array<Record<string, unknown>>;
beforeEach(async () => {
  t = await bootAudience();
  lines = [];
});
afterEach(async () => {
  await t.close();
});

function ctx(): PeerJobContext {
  return { id: 'job-1', signal: new AbortController().signal, container: t.app, log: jsonLogger({ write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) }) };
}

const computed = () => lines.filter((l) => l.msg === 'audience.snapshots.done').map((l) => l.computed);

describe('audience.snapshots', () => {
  it('stores devices per range, reach and languages, then waits for the next cadence', async () => {
    await seedUser(t.db, { tenantId: T1, createdAt: ago(1), devices: [{ surface: 'browser', os: 'Android' }] });
    await snapshotsJob.handle(undefined, ctx());
    const rows = await t.db.select({ key: analyticsSnapshots.key, range: analyticsSnapshots.range }).from(analyticsSnapshots);
    expect(rows.map((r) => `${r.key} ${r.range}`).sort()).toEqual([...RANGES.map((r) => `audience.devices ${r}`), 'audience.languages now', 'audience.reach now'].sort());
    await snapshotsJob.handle(undefined, ctx());
    await t.clock.advance(SNAPSHOT_EVERY_MS);
    await snapshotsJob.handle(undefined, ctx());
    expect(computed()).toEqual([RANGES.length + 2, 0, RANGES.length + 2]);
  });
});

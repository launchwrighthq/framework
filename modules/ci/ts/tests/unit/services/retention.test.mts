import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { DocrRegistry, type Manifest, planPrune, prune } from '../../../src/index.mts';
import { FakeRegistry } from '../../../src/testing/index.mts';

const NOW = Date.parse('2026-11-13T12:00:00Z');
const BUILD = /^[0-9a-f]{40}$/;
const digest = (c: string): string => `sha256:${c.repeat(64)}`;
const sha = (c: string): string => c.repeat(40);
const day = (n: number): string => new Date(NOW - n * 86_400_000).toISOString();
const manifest = (c: string, days: number, tags: string[] = [sha(c)], extra: Partial<Manifest> = {}): Manifest => ({ id: c, digest: digest(c), tags, updatedAt: day(days), ...extra });
const policy = { now: NOW, days: 14, keepNewest: 2, buildTag: BUILD, live: new Set<string>() };

describe('planPrune', () => {
  it('keeps a moving tag, a live digest, a recent manifest and the newest floor, and deletes the rest', () => {
    const plan = planPrune(
      [manifest('1', 1), manifest('2', 20, [sha('2'), 'production']), manifest('3', 30), manifest('4', 40), manifest('5', 50), manifest('6', 60, [])],
      { ...policy, live: new Set([digest('4')]) },
    );
    expect(plan.verdicts.map((v) => [v.manifest.id, v.rule, v.keep])).toEqual([
      ['1', 'recent', true],
      ['2', 'moving-tag', true],
      ['3', 'stale', false],
      ['4', 'live', true],
      ['5', 'stale', false],
      ['6', 'untagged', false],
    ]);
  });

  it('keeps the newest manifests up to keepNewest when every one is old', () => {
    const plan = planPrune([manifest('1', 30), manifest('2', 40), manifest('3', 50)], policy);
    expect(plan.verdicts.map((v) => v.rule)).toEqual(['floor', 'floor', 'stale']);
  });

  it('keeps a manifest with an unreadable time, which a date rule cannot judge', () => {
    const plan = planPrune([manifest('1', 30), manifest('2', 40), { ...manifest('3', 50), updatedAt: '' }], policy);
    expect(plan.verdicts.find((v) => v.manifest.id === '3')).toMatchObject({ keep: true, rule: 'undated' });
  });

  it('counts a layer that two manifests share once in the stored and freed bytes', () => {
    const base = { digest: digest('0'), bytes: 100 };
    const plan = planPrune(
      [manifest('1', 1, [sha('1')], { blobs: [base, { digest: digest('a'), bytes: 10 }] }), manifest('2', 99, [sha('2')], { blobs: [base, { digest: digest('b'), bytes: 7 }] })],
      { ...policy, keepNewest: 0 },
    );
    expect(plan).toMatchObject({ exact: true, storedBytes: 117, reclaimBytes: 7 });
  });
});

describe('prune', () => {
  const fake = (): FakeRegistry =>
    new FakeRegistry({ repositories: { app: [manifest('1', 1), manifest('2', 30), manifest('3', 40), manifest('4', 50)].map((m) => ({ ...m, id: m.id })) } });

  it('deletes nothing in a rehearsal and prints one line per manifest', async () => {
    const reg = fake();
    const lines: string[] = [];
    await prune(reg, { repositories: ['app'], days: 14, keepNewest: 2, buildTag: BUILD, now: NOW, apply: false, out: (l) => lines.push(l) });
    expect(reg.removed).toEqual([]);
    expect(lines).toContain('mode: rehearsal, nothing is deleted (--apply deletes)');
    expect(lines.filter((l) => /^ {2}(keep|delete)/.test(l))).toHaveLength(4);
  });

  it('deletes the stale manifests with apply and starts one garbage collection', async () => {
    const reg = fake();
    await prune(reg, { repositories: ['app'], days: 14, keepNewest: 2, buildTag: BUILD, now: NOW, apply: true, out: () => undefined });
    expect(reg.removed).toEqual([
      { repository: 'app', digest: digest('3') },
      { repository: 'app', digest: digest('4') },
    ]);
    expect(reg.collections).toBe(1);
  });

  it('keeps on DOCR the digests that an app pins and frees only the layers no kept manifest holds', async () => {
    const reg = new DocrRegistry({ token: 'dop_v1_x', registry: 'acme' }, { fetch: recordedFetch('fixtures/http/docr/prune.json') });
    const lines: string[] = [];
    const [plan] = await prune(reg, { repositories: ['app'], days: 14, keepNewest: 2, buildTag: BUILD, now: NOW, apply: true, out: (l) => lines.push(l) });
    expect(plan?.verdicts.map((v) => v.rule)).toEqual(['moving-tag', 'floor', 'live', 'untagged']);
    expect(plan?.reclaimBytes).toBe(1_000_000);
    expect(lines.at(-1)).toBe('garbage collection gc-7f3a started');
  });

  it('refuses a prune without repositories', async () => {
    await expect(prune(fake(), { repositories: [], days: 14, keepNewest: 2, buildTag: BUILD, now: NOW, apply: false, out: () => undefined })).rejects.toMatchObject({
      code: 'ci.registry.config',
    });
  });
});

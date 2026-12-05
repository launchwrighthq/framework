// Registry retention: which manifests survive a prune. The plan touches nothing, so the one
// decision that cannot be taken back is a pure function. The rules run in order and the first
// match wins, so a manifest is kept for the strongest reason that applies.
import { type DriverFactory, LaunchwrightError, Manager } from '@launchwrighthq/kernel';
import { DocrRegistry } from '../drivers/registry/docr.mts';
import type { Blob, Manifest, RegistryDriver } from '../drivers/registry/contract.mts';
import { FakeRegistry } from '../drivers/registry/fake.mts';
import { GhcrRegistry } from '../drivers/registry/ghcr.mts';

export type Rule = 'moving-tag' | 'live' | 'undated' | 'recent' | 'floor' | 'stale' | 'untagged';

export interface Verdict {
  manifest: Manifest;
  keep: boolean;
  rule: Rule;
}

export interface PrunePolicy {
  /** Epoch ms. Passed in, so a test owns the clock. */
  now: number;
  /** Keep every manifest updated within this many days. */
  days: number;
  /** Keep this many newest manifests whatever their age. */
  keepNewest: number;
  /** A tag the pipeline mints per build. Any other tag is a moving tag, and its manifest stays. */
  buildTag: RegExp;
  /** Digests a running deployment pins. They stay. */
  live: Set<string>;
}

export interface PrunePlan {
  verdicts: Verdict[];
  kept: Verdict[];
  deleted: Verdict[];
  /** The bytes the manifests hold now and the bytes a prune frees. Exact when every manifest lists its layers. */
  storedBytes: number;
  reclaimBytes: number;
  exact: boolean;
}

/** Epoch ms of a manifest. An unreadable time sorts to the oldest end, where the `undated` rule keeps it. */
function timeOf(m: Manifest): number {
  const t = Date.parse(m.updatedAt);
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
}

/** The size of the distinct layers of these manifests, each layer counted once. */
function uniqueBytes(vs: Verdict[], include: (b: Blob) => boolean = () => true): number {
  const seen = new Map<string, number>();
  for (const v of vs) for (const b of v.manifest.blobs ?? []) if (include(b)) seen.set(b.digest, b.bytes);
  return [...seen.values()].reduce((n, b) => n + b, 0);
}

const sum = (vs: Verdict[]): number => vs.reduce((n, v) => n + (v.manifest.bytes ?? 0), 0);

/**
 * Sorts every manifest into keep and delete, newest first. The rules in order: a moving tag, a
 * live digest, an unreadable time, an update within `days`, a place among the `keepNewest`
 * newest; else `untagged` or `stale`. The digest breaks a tie in time, so a rehearsal and an
 * apply give the same floor. Shared layers count once in the sizes.
 */
export function planPrune(manifests: Manifest[], policy: PrunePolicy): PrunePlan {
  const cutoff = policy.now - policy.days * 86_400_000;
  const ordered = [...manifests].sort((a, b) => timeOf(b) - timeOf(a) || a.digest.localeCompare(b.digest));
  const verdicts = ordered.map((m, index): Verdict => {
    if (m.tags.some((t) => !policy.buildTag.test(t))) return { manifest: m, keep: true, rule: 'moving-tag' };
    if (policy.live.has(m.digest)) return { manifest: m, keep: true, rule: 'live' };
    if (!Number.isFinite(Date.parse(m.updatedAt))) return { manifest: m, keep: true, rule: 'undated' };
    if (timeOf(m) >= cutoff) return { manifest: m, keep: true, rule: 'recent' };
    if (index < policy.keepNewest) return { manifest: m, keep: true, rule: 'floor' };
    return { manifest: m, keep: false, rule: m.tags.length === 0 ? 'untagged' : 'stale' };
  });
  const kept = verdicts.filter((v) => v.keep);
  const deleted = verdicts.filter((v) => !v.keep);
  const exact = verdicts.length > 0 && verdicts.every((v) => (v.manifest.blobs ?? []).length > 0);
  const keptBlobs = new Set(kept.flatMap((v) => (v.manifest.blobs ?? []).map((b) => b.digest)));
  return {
    verdicts,
    kept,
    deleted,
    exact,
    storedBytes: exact ? uniqueBytes(verdicts) : sum(verdicts),
    reclaimBytes: exact ? uniqueBytes(deleted, (b) => !keptBlobs.has(b.digest)) : sum(deleted),
  };
}

/** The registry drivers. `ci.registry.drivers.<name>` holds the config of each. */
export class RegistryManager extends Manager<RegistryDriver> {
  protected readonly kind = 'ci.registry';
  protected readonly drivers: Record<string, DriverFactory<RegistryDriver>> = {
    ghcr: (cfg) => new GhcrRegistry(cfg),
    docr: (cfg) => new DocrRegistry(cfg),
    fake: (cfg) => new FakeRegistry(cfg),
  };
}

export interface PruneOptions {
  repositories: string[];
  days: number;
  keepNewest: number;
  buildTag: RegExp;
  now: number;
  /** Deletes the `delete` verdicts. Without it, the prune is a rehearsal that writes nothing. */
  apply: boolean;
  out: (line: string) => void;
}

const short = (digest: string): string => digest.replace(/^sha256:/, '').slice(0, 12);
const mib = (bytes: number): string => `${(bytes / 1_048_576).toFixed(1)} MiB`;

/**
 * Plans the prune of each repository and, with `apply`, deletes the stale manifests. A driver with
 * `live` keeps every digest a deployment pins; one that cannot read them stops the prune. A driver
 * with `gc` starts one garbage collection after a deletion.
 */
export async function prune(driver: RegistryDriver, opts: PruneOptions): Promise<PrunePlan[]> {
  if (opts.repositories.length === 0) throw new LaunchwrightError('ci.registry.config', 'ci.registry.repositories is empty: name the repositories to prune', { context: { key: 'ci.registry.repositories' } });
  const live = driver.supports('live') && driver.liveDigests ? await driver.liveDigests() : new Set<string>();
  opts.out(`registry ${driver.name}: keep ${opts.days} days, the ${opts.keepNewest} newest, every moving tag${driver.supports('live') ? `, ${live.size} live digests` : ''}`);
  opts.out(opts.apply ? 'mode: apply, stale manifests are deleted' : 'mode: rehearsal, nothing is deleted (--apply deletes)');
  const plans: PrunePlan[] = [];
  let deleted = 0;
  for (const repository of opts.repositories) {
    const plan = planPrune(await driver.list(repository), { now: opts.now, days: opts.days, keepNewest: opts.keepNewest, buildTag: opts.buildTag, live });
    plans.push(plan);
    opts.out(`${repository}: ${plan.verdicts.length} manifests, ${plan.deleted.length} to delete, ${mib(plan.reclaimBytes)} of ${mib(plan.storedBytes)}${plan.exact ? '' : ' (sizes add up manifests, shared layers counted twice)'}`);
    for (const v of plan.verdicts) opts.out(`  ${v.keep ? 'keep  ' : 'delete'}  ${short(v.manifest.digest)}  ${v.rule.padEnd(10)}  ${v.manifest.tags.join(' ') || '-'}`);
    if (!opts.apply) continue;
    for (const v of plan.deleted) await driver.remove(repository, v.manifest);
    deleted += plan.deleted.length;
  }
  if (opts.apply && deleted > 0 && driver.supports('gc') && driver.collectGarbage) opts.out(`garbage collection ${await driver.collectGarbage()} started`);
  return plans;
}

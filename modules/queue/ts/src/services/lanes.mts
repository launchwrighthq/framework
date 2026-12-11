// Queue lanes: each job kind maps to one named lane by kind patterns.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export const DEFAULT_LANE = 'default';

/** True when `kind` matches `pattern`, in which `*` matches any text. */
export function kindMatches(pattern: string, kind: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`);
  return re.test(kind);
}

/** A kind pattern with an optional payload rule, `tenant.*[binding=api]`, as Python parses it. */
const PAYLOAD_RULE = /^(?<kind>[^[\]]+)(?:\[(?<field>[a-z_][a-z0-9_]*)=(?<value>[^[\]]*)\])?$/;

/** A payload value as Postgres `payload->>field` gives it: text as it is, JSON for the rest, null for none. */
function fieldText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** True when the job matches `pattern`. A payload rule needs `payload`, and its field must read the value. */
function patternMatches(pattern: string, kind: string, payload: unknown): boolean {
  const rule = PAYLOAD_RULE.exec(pattern)?.groups;
  if (rule === undefined || !kindMatches(rule.kind as string, kind)) return false;
  if (rule.field === undefined) return true;
  if (typeof payload !== 'object' || payload === null) return false;
  return fieldText((payload as Record<string, unknown>)[rule.field]) === rule.value;
}

/**
 * The lane map of config `queue.lanes` and `queue.defaultLane`. The longest pattern that matches a
 * job wins. A job that matches no pattern goes to the default lane. The Python queue has the same rules,
 * payload rules included: a pattern `tenant.*[binding=api]` matches only with the payload.
 */
export class Lanes {
  constructor(
    readonly patterns: Readonly<Record<string, readonly string[]>> = {},
    readonly defaultLane: string = DEFAULT_LANE,
  ) {}

  /** Every lane: the configured ones, then the default lane. */
  get names(): string[] {
    const names = Object.keys(this.patterns);
    return names.includes(this.defaultLane) ? names : [...names, this.defaultLane];
  }

  /**
   * The lane of a job of `kind` with `payload`. Without a payload, a payload rule matches nothing.
   * Throws `queue.lane.ambiguous` when two lanes have matching patterns of the same length.
   */
  laneOf(kind: string, payload?: unknown): string {
    const best = new Map<string, number>();
    for (const [lane, patterns] of Object.entries(this.patterns)) {
      for (const p of patterns) if (patternMatches(p, kind, payload)) best.set(lane, Math.max(best.get(lane) ?? -1, p.length));
    }
    if (best.size === 0) return this.defaultLane;
    const top = Math.max(...best.values());
    const winners = [...best].filter(([, n]) => n === top).map(([lane]) => lane).sort();
    if (winners.length > 1) {
      throw new LaunchwrightError('queue.lane.ambiguous', `Job kind "${kind}" matches patterns of equal length in lanes ${winners.join(', ')}.`, { context: { kind, lanes: winners } });
    }
    return winners[0] as string;
  }

  /** Throws `queue.lane.ambiguous` for the first kind with no single lane. */
  check(kinds: Iterable<string>): void {
    for (const kind of kinds) this.laneOf(kind);
  }

  /** The kinds of `kinds` that belong to `lanes`. No lanes: every kind. Throws `queue.lane.unknown` for a lane that the map does not name. */
  select(kinds: Iterable<string>, lanes: readonly string[] | undefined): string[] {
    const all = [...kinds];
    if (!lanes || lanes.length === 0) return all;
    const unknown = lanes.filter((l) => !this.names.includes(l)).sort();
    if (unknown.length > 0) {
      throw new LaunchwrightError('queue.lane.unknown', `Lanes ${unknown.join(', ')} are not in config queue.lanes.`, { context: { lanes: unknown } });
    }
    return all.filter((k) => lanes.includes(this.laneOf(k)));
  }
}

/** The lanes of a `--lanes a,b` (or `--lanes=a,b`) flag in `argv`, or undefined without the flag. */
export function lanesFlag(argv: readonly string[]): string[] | undefined {
  const at = argv.findIndex((a) => a === '--lanes' || a.startsWith('--lanes='));
  if (at < 0) return undefined;
  const arg = argv[at] as string;
  const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : (argv[at + 1] ?? '');
  return value
    .split(',')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** The lanes of process `process` of app `app` in the resolved apps of section `apps`. */
export function processLanes(apps: ReadonlyArray<{ name: string; processes: ReadonlyArray<{ name: string; lanes?: string[] | undefined }> }>, app: string, process: string): string[] | undefined {
  const lanes = apps.find((a) => a.name === app)?.processes.find((p) => p.name === process)?.lanes;
  return lanes && lanes.length > 0 ? [...lanes] : undefined;
}

/** True when some kind matches both patterns, in which `*` matches any text. */
export function patternsOverlap(a: string, b: string): boolean {
  const seen = new Map<string, boolean>();
  const walk = (i: number, j: number): boolean => {
    const id = `${i}:${j}`;
    const known = seen.get(id);
    if (known !== undefined) return known;
    seen.set(id, false);
    let ok = i === a.length && j === b.length;
    if (!ok && a[i] === '*') ok = walk(i + 1, j) || (j < b.length && b[j] !== '*' && walk(i, j + 1));
    if (!ok && b[j] === '*') ok = walk(i, j + 1) || (i < a.length && a[i] !== '*' && walk(i + 1, j));
    if (!ok && i < a.length && j < b.length && a[i] !== '*' && a[i] === b[j]) ok = walk(i + 1, j + 1);
    seen.set(id, ok);
    return ok;
  };
  return walk(0, 0);
}

/** One pair of lanes whose patterns of equal length can match one kind. */
export interface LaneClash {
  lanes: [string, string];
  patterns: [string, string];
  message: string;
}

/**
 * The pairs of patterns of config `queue.lanes` in two lanes that have equal length and can match
 * one kind. Such a kind has no single lane, so `lw check` reports each pair.
 */
export function laneClashes(lanes: Readonly<Record<string, readonly string[]>>): LaneClash[] {
  const out: LaneClash[] = [];
  const entries = Object.entries(lanes).flatMap(([lane, patterns]) => patterns.map((p) => [lane, p] as const));
  entries.forEach(([la, pa], n) => {
    for (const [lb, pb] of entries.slice(n + 1)) {
      if (la === lb || pa.length !== pb.length || !patternsOverlap(pa, pb)) continue;
      out.push({ lanes: [la, lb], patterns: [pa, pb], message: `queue.lanes: pattern ${pa} of lane ${la} and pattern ${pb} of lane ${lb} have equal length and match one kind` });
    }
  });
  return out;
}

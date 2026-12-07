// Reads the numbers of one Lighthouse report (LHR): the metrics, the failed audits with their hint
// ids, and the LCP element with its four phases.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type HintId, hintOf } from './hints.mts';

/** The fields of a Lighthouse audit result that `perf` reads. */
export interface LhrAudit {
  id: string;
  title: string;
  score: number | null;
  scoreDisplayMode: string;
  numericValue?: number;
  numericUnit?: string;
  metricSavings?: Record<string, number | undefined>;
  details?: { type?: string; items?: unknown[] };
}

/** The fields of a Lighthouse report that `perf` reads. */
export interface Lhr {
  lighthouseVersion: string;
  requestedUrl?: string;
  finalDisplayedUrl?: string;
  fetchTime?: string;
  runtimeError?: { code: string; message: string };
  environment?: { hostUserAgent?: string };
  configSettings?: { formFactor?: string };
  audits: Record<string, LhrAudit>;
  categories: Record<string, { score: number | null; auditRefs: Array<{ id: string; group?: string }> }>;
}

/** The metrics of one run, in the order of the printed table. */
export const METRICS = ['score', 'lcpMs', 'fcpMs', 'siMs', 'tbtMs', 'cls', 'ttfbMs', 'bytesKb', 'thirdPartyMs'] as const;
export type MetricName = (typeof METRICS)[number];
export type RunMetrics = Record<MetricName, number>;

/** A metric where a higher value is better. Every other metric is better when it is lower. */
export const HIGHER_IS_BETTER: ReadonlySet<MetricName> = new Set(['score']);

/** A failed performance audit of one run, with the hint id of the fix catalogue. */
export interface Finding {
  audit: string;
  title: string;
  /** The Lighthouse score of the audit, 0 to 1. */
  score: number;
  hint: HintId;
  /** The largest estimated saving on LCP, FCP, TBT or INP, in milliseconds. */
  savingMs?: number;
  /** The estimated saving in KiB (1024 bytes), for an audit that counts bytes. */
  savingKib?: number;
  /** The estimated saving on cumulative layout shift. */
  savingCls?: number;
}

/** The LCP element and its four phases in milliseconds. A phase that the element does not have is null. */
export interface LcpFacts {
  selector: string | null;
  snippet: string | null;
  label: string | null;
  phases: { ttfbMs: number | null; loadDelayMs: number | null; loadTimeMs: number | null; renderDelayMs: number | null };
}

/** Lighthouse marks an audit as passed at this score and above. */
const PASS_SCORE = 0.9;
const SAVING_METRICS = ['LCP', 'FCP', 'TBT', 'INP'] as const;
const SCORED_MODES = new Set(['numeric', 'binary', 'metricSavings']);
/** The groups of the performance category that hold no fixable finding. */
const NO_FINDING_GROUPS = new Set(['metrics', 'hidden']);

const ms = (n: number | undefined): number => Math.round(n ?? 0);
const kib = (bytes: number | undefined): number => Math.round(((bytes ?? 0) / 1024) * 10) / 10;

function audit(lhr: Lhr, id: string): LhrAudit | undefined {
  return lhr.audits[id];
}

/** The error of a run that loaded no page: the runtime error of Lighthouse, or a missing performance score. */
export function loadError(lhr: Lhr): string | undefined {
  if (lhr.runtimeError !== undefined) return `${lhr.runtimeError.code}: ${lhr.runtimeError.message}`;
  const score = lhr.categories.performance?.score;
  if (score === null || score === undefined) return 'the report has no performance score';
  return undefined;
}

/** The main-thread time of third-party scripts, in milliseconds: the sum over the entities of the third parties insight. */
function thirdPartyMs(lhr: Lhr): number {
  const items = (audit(lhr, 'third-parties-insight')?.details?.items ?? []) as Array<{ mainThreadTime?: number }>;
  return ms(items.reduce((sum, item) => sum + (item.mainThreadTime ?? 0), 0));
}

/** The metrics of one report. Throws `perf.report.invalid` for a report without a performance score. */
export function runMetrics(lhr: Lhr): RunMetrics {
  const error = loadError(lhr);
  if (error !== undefined) throw new LaunchwrightError('perf.report.invalid', `perf.report.invalid: ${error}`, { context: { url: lhr.requestedUrl } });
  return {
    score: Math.round((lhr.categories.performance?.score ?? 0) * 100),
    lcpMs: ms(audit(lhr, 'largest-contentful-paint')?.numericValue),
    fcpMs: ms(audit(lhr, 'first-contentful-paint')?.numericValue),
    siMs: ms(audit(lhr, 'speed-index')?.numericValue),
    tbtMs: ms(audit(lhr, 'total-blocking-time')?.numericValue),
    cls: Math.round((audit(lhr, 'cumulative-layout-shift')?.numericValue ?? 0) * 1000) / 1000,
    ttfbMs: ms(audit(lhr, 'server-response-time')?.numericValue),
    bytesKb: kib(audit(lhr, 'total-byte-weight')?.numericValue),
    thirdPartyMs: thirdPartyMs(lhr),
  };
}

function savings(a: LhrAudit): Pick<Finding, 'savingMs' | 'savingKib' | 'savingCls'> {
  const out: Pick<Finding, 'savingMs' | 'savingKib' | 'savingCls'> = {};
  const best = Math.max(0, ...SAVING_METRICS.map((m) => a.metricSavings?.[m] ?? 0));
  if (best > 0) out.savingMs = ms(best);
  if (a.numericUnit === 'byte' && (a.numericValue ?? 0) > 0) out.savingKib = kib(a.numericValue);
  const cls = a.metricSavings?.CLS ?? 0;
  if (cls > 0) out.savingCls = Math.round(cls * 1000) / 1000;
  return out;
}

/**
 * The failed audits of the performance category: a scored audit below 0.9 outside the metric and
 * hidden groups. Largest saving first: milliseconds, then KiB. An audit that the catalogue does not
 * know throws `perf.hint.unknown`.
 */
export function findings(lhr: Lhr): Finding[] {
  const out: Finding[] = [];
  for (const ref of lhr.categories.performance?.auditRefs ?? []) {
    if (ref.group !== undefined && NO_FINDING_GROUPS.has(ref.group)) continue;
    const a = audit(lhr, ref.id);
    if (a === undefined || a.score === null || !SCORED_MODES.has(a.scoreDisplayMode) || a.score >= PASS_SCORE) continue;
    const hint = hintOf(ref.id);
    if (hint === undefined) {
      throw new LaunchwrightError('perf.hint.unknown', `perf.hint.unknown: audit ${ref.id} has no hint id; Lighthouse ${lhr.lighthouseVersion} is not the pinned version`, {
        context: { audit: ref.id, lighthouse: lhr.lighthouseVersion },
      });
    }
    out.push({ audit: ref.id, title: a.title, score: a.score, hint, ...savings(a) });
  }
  return out.sort((x, y) => (y.savingMs ?? 0) - (x.savingMs ?? 0) || (y.savingKib ?? 0) - (x.savingKib ?? 0) || (x.audit < y.audit ? -1 : 1));
}

interface BreakdownItem {
  type?: string;
  items?: Array<{ subpart?: string; duration?: number }>;
  selector?: string;
  snippet?: string;
  nodeLabel?: string;
}

/** The LCP element and its phases from the LCP breakdown insight, or null when the report has none. */
export function lcpFacts(lhr: Lhr): LcpFacts | null {
  const items = audit(lhr, 'lcp-breakdown-insight')?.details?.items as BreakdownItem[] | undefined;
  if (items === undefined || items.length === 0) return null;
  const node = items.find((i) => i.type === 'node');
  const parts = new Map((items.find((i) => i.type === 'table')?.items ?? []).map((p) => [p.subpart, p.duration]));
  const phase = (name: string): number | null => (parts.has(name) ? ms(parts.get(name)) : null);
  return {
    selector: node?.selector ?? null,
    snippet: node?.snippet ?? null,
    label: node?.nodeLabel ?? null,
    phases: { ttfbMs: phase('timeToFirstByte'), loadDelayMs: phase('resourceLoadDelay'), loadTimeMs: phase('resourceLoadDuration'), renderDelayMs: phase('elementRenderDelay') },
  };
}

/** The scores of every category of a report, 0 to 100. A run with `--all` has the other categories too. */
export function categoryScores(lhr: Lhr): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, c] of Object.entries(lhr.categories)) if (c.score !== null) out[name] = Math.round(c.score * 100);
  return out;
}

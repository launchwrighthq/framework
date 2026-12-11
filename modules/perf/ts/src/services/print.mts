// The printed lines of `lw perf run` and `lw perf compare`.
import { budgetLine } from './budgets.mts';
import type { Comparison } from './compare.mts';
import { LIGHTHOUSE_VERSION } from './hints.mts';
import type { Finding, LcpFacts, MetricName } from './report.mts';
import type { MeasuredPage, Summary } from './summary.mts';

/** The columns of the run table: header, metric and unit. */
const COLUMNS: ReadonlyArray<[string, MetricName, string]> = [
  ['Score', 'score', ''],
  ['LCP', 'lcpMs', ' ms'],
  ['FCP', 'fcpMs', ' ms'],
  ['SI', 'siMs', ' ms'],
  ['TBT', 'tbtMs', ' ms'],
  ['CLS', 'cls', ''],
  ['TTFB', 'ttfbMs', ' ms'],
  ['Bytes', 'bytesKb', ' KiB'],
  ['Third party', 'thirdPartyMs', ' ms'],
];

/** Rows of cells as lines, each column padded to its widest cell. */
export function table(rows: string[][]): string[] {
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length))) ?? [];
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i] ?? 0))).join('  '));
}

/** One cell: the median and the min-max range of the runs, such as `1830 ms (1790-1910)`. */
function cell(p: MeasuredPage, metric: MetricName, unit: string): string {
  const s = p.spread[metric];
  const range = s.min === s.max ? '' : ` (${s.min}-${s.max})`;
  return `${p.median.metrics[metric]}${unit}${range}`;
}

const phase = (n: number | null): string => (n === null ? '-' : `${n} ms`);

function lcpLines(lcp: LcpFacts | null): string[] {
  if (lcp === null) return ['  LCP element: none in the report'];
  const element = [lcp.selector, lcp.snippet].filter((v) => v !== null).join(' ');
  const p = lcp.phases;
  return [
    `  LCP element: ${element === '' ? 'unknown' : element}`,
    `  LCP phases: time to first byte ${phase(p.ttfbMs)}, load delay ${phase(p.loadDelayMs)}, load time ${phase(p.loadTimeMs)}, render delay ${phase(p.renderDelayMs)}`,
  ];
}

function saving(f: Finding): string {
  const parts = [f.savingMs === undefined ? '' : `${f.savingMs} ms`, f.savingKib === undefined ? '' : `${f.savingKib} KiB`, f.savingCls === undefined ? '' : `CLS ${f.savingCls}`].filter((s) => s !== '');
  return parts.length === 0 ? 'no estimate' : parts.join(', ');
}

/** The lines of a finished run: the table, the LCP and findings of each page, each failed page and each broken budget. */
export function runLines(summary: Summary): string[] {
  const measured = summary.pages.filter((p): p is MeasuredPage => p.ok);
  const out = [`lw perf run ${summary.runId}: ${summary.origin}, ${summary.form}, ${summary.runs} runs per page, Lighthouse ${summary.lighthouse}, Chromium ${summary.chromium}, host ${summary.host}, ${summary.date}`];
  if (measured.length > 0) out.push(...table([['Page', ...COLUMNS.map((c) => c[0])], ...measured.map((p) => [p.page, ...COLUMNS.map(([, m, u]) => cell(p, m, u))])]));
  for (const p of summary.pages) {
    out.push('', `${p.page} (${p.url})`);
    if (!p.ok) {
      out.push(`  failed to load: ${p.error}`);
      continue;
    }
    out.push(`  median: run ${p.median.run} of ${p.runs.length}`, ...lcpLines(p.lcp));
    const others = Object.entries(p.categories).filter(([name]) => name !== 'performance');
    if (others.length > 0) out.push(`  other categories (run 1): ${others.map(([name, score]) => `${name} ${score}`).join(', ')}`);
    if (p.findings.length === 0) out.push('  no failed audit');
    for (const f of p.findings) {
      out.push(`  finding ${f.audit}: ${f.title}; saving ${saving(f)}; hint ${f.hint}`);
      if (f.uncatalogued === true) out.push(`  warning: audit ${f.audit} is not in the hint catalogue of Lighthouse ${LIGHTHOUSE_VERSION}; the report comes from Lighthouse ${summary.lighthouse}`);
    }
  }
  if (summary.budgets.length > 0) out.push('', ...summary.budgets.map(budgetLine));
  return out;
}

/** The lines of a comparison: one row per page and metric, then the pages of one run only. */
export function compareLines(c: Comparison): string[] {
  const out = [`lw perf compare ${c.a} -> ${c.b}`];
  if (c.rows.length > 0) out.push(...table([['Page', 'Metric', 'A', 'B', 'Change', 'Spread', 'Verdict'], ...c.rows.map((r) => [r.page, r.metric, String(r.a), String(r.b), `${r.change > 0 ? '+' : ''}${r.change}`, String(r.spread), r.verdict === 'no-spread' ? 'no spread (1 run)' : r.verdict])]));
  else out.push('no page that both runs measured');
  for (const page of c.onlyA) out.push(`${page}: only in ${c.a}`);
  for (const page of c.onlyB) out.push(`${page}: only in ${c.b}`);
  return out;
}

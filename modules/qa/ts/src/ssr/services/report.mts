// The report of a parity run: `report.json` and `report.txt` in the run folder, with the
// screenshots beside them.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { UrlResult } from './run.mts';
import type { ParityTarget } from './targets.mts';

export interface ParityReport {
  app: string;
  origin: string;
  mini: boolean;
  widths: readonly number[];
  /** True when every probed URL passed. */
  passed: boolean;
  results: UrlResult[];
  /** The page routes that the run did not visit: `skipped` and `client-rendered`. */
  listed: Array<Pick<ParityTarget, 'page' | 'route' | 'status'>>;
}

export function parityReport(o: Omit<ParityReport, 'passed' | 'listed'> & { targets: readonly ParityTarget[] }): ParityReport {
  const { targets, ...rest } = o;
  const listed = targets.filter((t) => t.status !== 'visit').map(({ page, route, status }) => ({ page, route, status }));
  return { ...rest, passed: o.results.every((r) => r.pass), listed };
}

const pct = (ratio: number): string => `${(ratio * 100).toFixed(3)}%`;

/** The text table: one row per URL and width, then one row per page route the run did not visit. */
export function reportLines(report: ParityReport): string[] {
  const rows = [['RESULT', 'WIDTH', 'URL', 'PIXELS', 'REMOVED', 'ERRORS', 'SCREENSHOTS']];
  for (const r of report.results) {
    rows.push([r.pass ? 'pass' : 'FAIL', String(r.width), r.url, pct(r.diffRatio), String(r.removedNodes), String(r.consoleErrors.length), `${r.screenshots.a} ${r.screenshots.b}`]);
  }
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => (row[i] ?? '').length)));
  const lines = rows.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i] ?? 0))).join('  '));
  for (const r of report.results.filter((x) => !x.pass)) lines.push(`  ${r.url} at ${r.width}: ${r.reasons.join('; ')}`);
  for (const r of report.results.filter((x) => x.notes.length > 0)) lines.push(`  note ${r.url} at ${r.width}: ${r.notes.join('; ')}`);
  for (const t of report.listed) lines.push(`${t.status} ${t.page} (${t.route})`);
  const failed = report.results.filter((r) => !r.pass).length;
  lines.push(`${report.results.length - failed} of ${report.results.length} passed, ${report.listed.length} not visited`);
  return lines;
}

/** Writes `report.json` and `report.txt` to `dir` and returns the text lines. */
export async function writeReport(dir: string, report: ParityReport): Promise<string[]> {
  const lines = reportLines(report);
  await writeFile(join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(dir, 'report.txt'), `${lines.join('\n')}\n`);
  return lines;
}

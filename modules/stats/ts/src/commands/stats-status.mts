// `lw stats status [--json]` and `lw stats run [key]`: the status of each source, and one run in
// the terminal.
import type { RunReport, SourceStatus } from '../services/engine.mts';
import { STATS } from '../tokens.mts';
import type { StatsCommandOptions } from './stats-triggers.mts';

const HEADER = ['key', 'kind', 'driver', 'last run', 'rows', 'ms', 'complete', 'covered from', 'trigger', 'warnings'];

const when = (at: Date | null): string => (at === null ? '-' : at.toISOString());

function cells(s: SourceStatus): string[] {
  return [s.key, s.kind, s.driver, when(s.lastRunAt), String(s.rows), String(s.ms), s.complete ? 'yes' : 'no', when(s.coveredFrom), s.trigger, String(s.warnings.length)];
}

/** The rows as lines with each column padded to its widest cell. */
function columns(rows: readonly string[][]): string[] {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd());
}

export async function statsStatus(format: 'table' | 'json', opts: StatsCommandOptions): Promise<number> {
  const status = await opts.app.get(STATS).status();
  if (format === 'json') opts.out(JSON.stringify(status, null, 2));
  else if (status.length === 0) opts.out('no stats source is registered');
  else for (const line of columns([HEADER, ...status.map(cells)])) opts.out(line);
  return 0;
}

const reportLine = (r: RunReport): string =>
  `${r.source}: ${r.rows} rows in ${r.ms} ms, ${r.complete ? 'complete' : 'backfilling'}, covered from ${r.coveredFrom.toISOString()}`;

/** Runs one source, or every source. With a failed source, `runAll` still runs the others and then throws `stats.run.failed`. */
export async function statsRun(key: string | undefined, opts: StatsCommandOptions): Promise<number> {
  const engine = opts.app.get(STATS);
  const reports = key === undefined ? await engine.runAll() : [await engine.run(key)];
  if (reports.length === 0) opts.out('no stats source is registered');
  for (const r of reports) opts.out(reportLine(r));
  return 0;
}

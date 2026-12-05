// The view of one run from its ledger: the cases of a model run with the output of each variant
// side by side, or the first rows of each variant of a data run.
import type { LedgerRecord } from './ledger.mts';
import type { RunRecord } from './run.mts';

export const MAX_CASES = 200;

export interface CaseOutput {
  output?: unknown;
  score?: number | null;
  passed?: boolean | null;
  why?: string | null;
  latencyMs?: number;
  usd?: number | null;
  error?: string;
}

export interface RunCase {
  id: string;
  input: unknown;
  expected?: unknown;
  outputs: Record<string, CaseOutput>;
}

export interface RunView {
  run: RunRecord;
  /** A model run: the cases at the first concurrency level, in ledger order, `MAX_CASES` at most. */
  cases?: RunCase[];
  /** A data run: the first rows of each variant. */
  rows?: Record<string, unknown[]>;
}

const OUTPUT_KEYS = ['output', 'score', 'passed', 'why', 'latencyMs', 'usd', 'error'] as const;

function caseOutput(r: LedgerRecord): CaseOutput {
  const out: Record<string, unknown> = {};
  for (const key of OUTPUT_KEYS) if (r[key] !== undefined) out[key] = r[key];
  return out as CaseOutput;
}

function casesOf(run: RunRecord, records: LedgerRecord[]): RunCase[] {
  const level = run.flags.concurrency?.[0] ?? 1;
  const byId = new Map<string, RunCase>();
  for (const r of records) {
    if (typeof r.case !== 'string' || r.concurrency !== level) continue;
    let entry = byId.get(r.case);
    if (!entry) {
      if (byId.size >= MAX_CASES) continue;
      entry = { id: r.case, input: r.input, ...(r.expected !== undefined ? { expected: r.expected } : {}), outputs: {} };
      byId.set(r.case, entry);
    }
    entry.outputs[r.variant as string] = caseOutput(r);
  }
  return [...byId.values()];
}

export function runView(run: RunRecord, records: LedgerRecord[]): RunView {
  const data = records.filter((r) => r.unit.startsWith('data:'));
  if (data.length > 0) return { run, rows: Object.fromEntries(data.map((r) => [r.variant as string, r.rows as unknown[]])) };
  const cases = casesOf(run, records);
  return cases.length > 0 ? { run, cases } : { run };
}

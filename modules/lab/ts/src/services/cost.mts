// The flags of `lw lab run` and the cost rules that TS checks before a run starts. The gates that
// need the drivers and the prices of each variant run in Python (`services/cost.py`).
import { runsOf } from './ledger.mts';
import { RUN_ID_RE, type RunRecord } from './run.mts';

export interface RunFlags {
  /** Print the units and the estimated USD, and call nothing. */
  dryRun?: boolean;
  allowNetwork?: boolean;
  rent?: boolean;
  maxUsd?: number;
  /** The concurrency sweep of a model run, such as `[1, 8, 32]`. */
  concurrency?: number[];
  /** A run id. A case that passed there and fails now exits 1. */
  baseline?: string;
}

/** One line per flag rule that `flags` breaks. A run that can spend money needs `maxUsd`. */
export function costFlagFailures(flags: RunFlags): string[] {
  const out: string[] = [];
  if ((flags.allowNetwork || flags.rent) && flags.maxUsd === undefined) out.push('--allow-network and --rent need --max-usd <n>');
  if (flags.maxUsd !== undefined && !(flags.maxUsd >= 0)) out.push(`--max-usd ${flags.maxUsd} is not 0 or more`);
  if (flags.concurrency && (flags.concurrency.length === 0 || flags.concurrency.some((c) => !Number.isInteger(c) || c < 1))) {
    out.push(`--concurrency ${flags.concurrency.join(',')} needs whole numbers of 1 or more`);
  }
  if (flags.baseline !== undefined && !RUN_ID_RE.test(flags.baseline)) out.push(`--baseline ${flags.baseline} is not a run id`);
  return out;
}

/** The `flags` object of `run.json`: only the flags that change the run. */
export function flagRecord(flags: RunFlags): RunRecord['flags'] {
  return {
    ...(flags.allowNetwork ? { allowNetwork: true } : {}),
    ...(flags.rent ? { rent: true } : {}),
    ...(flags.maxUsd !== undefined ? { maxUsd: flags.maxUsd } : {}),
    ...(flags.concurrency && flags.concurrency.join(',') !== '1' ? { concurrency: flags.concurrency } : {}),
    ...(flags.baseline !== undefined ? { baseline: flags.baseline } : {}),
  };
}

/** The USD that the runs of the experiment folder `dir` spent, or null when it has no run. */
export async function spentUsd(dir: string): Promise<number | null> {
  const runs = await runsOf(dir);
  return runs.length === 0 ? null : runs.reduce((sum, r) => sum + r.run.result.totalUsd, 0);
}

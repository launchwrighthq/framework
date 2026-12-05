// `lw test --shard <i>/<n>`: a split of the plan files by weight, across both runners.
// Every shard job computes the same split from the same files and weights.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface Shard {
  /** 1 to `total`. */
  index: number;
  total: number;
}

/** Reads `<i>/<n>`. Throws `testing.plan` for any other text. */
export function parseShard(text: string): Shard {
  const m = /^(\d+)\/(\d+)$/.exec(text);
  const index = Number(m?.[1]);
  const total = Number(m?.[2]);
  if (!m || index < 1 || total < 1 || index > total) {
    throw new LaunchwrightError('testing.plan', `--shard ${text} is not <i>/<n> with 1 <= i <= n, for example --shard 2/4.`, { context: { shard: text } });
  }
  return { index, total };
}

/**
 * The files of one shard. The heaviest file goes first to the lightest shard (the lowest index on a
 * tie), so the shards differ by at most the weight of the heaviest file. A file without a weight
 * weighs 1. The shard keeps the order of `files`.
 */
export function shardFiles(files: string[], weights: ReadonlyMap<string, number>, shard: Shard): string[] {
  const weight = (f: string): number => weights.get(f) ?? 1;
  const sorted = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0));
  const loads = Array.from({ length: shard.total }, () => 0);
  const mine = new Set<string>();
  for (const f of sorted) {
    let at = 0;
    for (let i = 1; i < loads.length; i++) if ((loads[i] as number) < (loads[at] as number)) at = i;
    loads[at] = (loads[at] as number) + weight(f);
    if (at === shard.index - 1) mine.add(f);
  }
  return files.filter((f, i) => mine.has(f) && files.indexOf(f) === i);
}

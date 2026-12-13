// `lw audience seo backfill [--days <n>] [--tenant <id>] [--engine <name>]`: reads the history of
// each configured site and engine once, Google up to 480 days and Bing and Yandex up to 180, and
// upserts the rows. The command spec `audience` of `backfill.command.mts` sends `seo` here.
import type { Token } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { SEO } from '../tokens.mts';

export const SEO_BACKFILL_USAGE = [
  'usage: lw audience seo backfill [--days <n>] [--tenant <id>] [--engine <name>]',
  '  read up to <n> days (default and limit 480) of each search console site; each engine reads its own limit at most',
];

/** The longest history that any engine serves: Google keeps 16 months. */
const MAX_DAYS = 480;

export interface SeoBackfillOptions {
  app: { get<T>(token: Token<T>): T };
  out: (line: string) => void;
  err: (line: string) => void;
}

/** The days of `--days`: a whole number from 1 to 480. */
function daysOf(value: string | undefined): number {
  if (value === undefined) return MAX_DAYS;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new UsageError(`--days takes a whole number from 1 to ${MAX_DAYS}, not ${value}`);
  return days;
}

/** Runs `seo backfill` with the words after `seo`. Gives the exit code: 1 when a site and engine failed. */
export function seoBackfill(args: string[], opts: SeoBackfillOptions): Promise<number> {
  return runCommand(
    async () => {
      const parsed = parseCommandArgs({ values: ['days', 'tenant', 'engine'] }, args);
      if (parsed.positionals.join(' ') !== 'backfill') throw new UsageError(`unknown subcommand seo ${parsed.positionals.join(' ')}`.trim());
      const { tenant, engine } = parsed.values;
      const report = await opts.app.get(SEO).import({ days: daysOf(parsed.values.days), ...(tenant === undefined ? {} : { tenantId: tenant }), ...(engine === undefined ? {} : { engine }) });
      for (const f of report.failed) opts.err(`lw audience: ${f.engine} of tenant ${f.tenantId} failed: ${f.code}: ${f.message}`);
      opts.out(`read ${report.read} sites and engines: ${report.rows} rows, ${report.changed} written, ${report.failed.length} failed`);
      return report.failed.length > 0 ? 1 : 0;
    },
    { err: opts.err, lines: SEO_BACKFILL_USAGE, prefix: 'lw audience: ', format: (e) => `lw audience: ${e.message}` },
  );
}

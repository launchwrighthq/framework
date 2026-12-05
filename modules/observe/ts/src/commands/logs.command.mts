// `lw logs`: read the shipped log lines with the same driver that the app writes to.
import { CLOCK, type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import type { LogEntry } from '../drivers/log/contract.mts';
import type { LogManager } from '../services/managers.mts';
import { LOGS } from '../tokens.mts';

/** The app part that the observe commands read. The CLI boots the app of the project. */
export interface ObserveApp {
  get(token: typeof LOGS): LogManager;
  get(token: typeof CLOCK): Clock;
}

export interface LogsCommandOptions {
  out: (line: string) => void;
  err: (line: string) => void;
  app: ObserveApp;
}

const USAGE = [
  'usage: lw logs [QUERY] [--since 15m|2h|1d|<ISO time>] [--until <ISO time>] [--limit N] [--driver NAME] [--json]',
  '  QUERY is in the language of the log sink: LogsQL for victorialogs, the search syntax for datadog. Default: every line.',
];

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** The time that `--since` names: a duration back from `now` (`15m`, `2h`, `1d`) or an ISO time. */
export function sinceTime(text: string, now: number): Date {
  const m = /^(\d+)([smhd])$/.exec(text);
  if (m) return new Date(now - Number(m[1]) * (UNITS[m[2] as string] as number));
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw new UsageError(`--since must be a duration such as 15m or an ISO time, not ${text}`);
  return new Date(ms);
}

function format(e: LogEntry): string {
  const fields = Object.keys(e.fields).length > 0 ? ` ${JSON.stringify(e.fields)}` : '';
  return `${e.time} ${e.level.padEnd(5)} ${e.msg}${fields}`;
}

async function run(args: string[], opts: LogsCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ values: ['since', 'until', 'limit', 'driver'], switches: ['json'] }, args);
  const { values, positionals } = parsed;
  const limit = Number(values.limit ?? '100');
  if (!Number.isInteger(limit) || limit < 1) throw new UsageError('--limit must be a positive integer');
  const now = opts.app.get(CLOCK).now();
  const driver = opts.app.get(LOGS).driver(values.driver);
  if (!driver.supports('query') || driver.query === undefined) {
    throw new UsageError(`the log driver ${driver.name} cannot read lines back; use victorialogs or datadog`);
  }
  const entries = await driver.query({
    text: positionals.join(' '),
    since: sinceTime(values.since ?? '15m', now),
    ...(values.until ? { until: sinceTime(values.until, now) } : {}),
    limit,
  });
  for (const e of entries) opts.out(parsed.switches.has('json') ? JSON.stringify(e) : format(e));
  opts.err(`${entries.length} lines from ${driver.name}`);
  return 0;
}

/** The command spec. The CLI boots the app and registers it under its name. */
export const logsCommand = {
  name: 'logs',
  summary: 'Read the shipped log lines through the log driver of the project',
  app: 'boot' as const,
  async run(args: string[], opts: LogsCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(error.message);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default logsCommand;

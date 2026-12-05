// `lw ratelimit status [policy] [field=value ...]`: the policies, their stores and current buckets.
import { CLOCK, LaunchwrightError, type Token } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import type { RateLimiter } from '../services/limiter.mts';
import { RATELIMIT } from '../tokens.mts';

export interface RatelimitCommandOptions {
  /** The booted app. `lw` passes it, because the spec sets `app: 'boot'`. */
  app: { get<T>(token: Token<T>): T };
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw ratelimit status                         every policy, its store and its current buckets',
  '       lw ratelimit status <policy> [field=value]  the bucket of one subject, for example ip=203.0.113.9',
];

function windowText(ms: number): string {
  for (const [unit, size] of [
    ['d', 86_400_000],
    ['h', 3_600_000],
    ['m', 60_000],
    ['s', 1_000],
  ] as const) {
    if (ms % size === 0) return `${ms / size}${unit}`;
  }
  return `${ms}ms`;
}

async function all(limiter: RateLimiter, opts: RatelimitCommandOptions): Promise<number> {
  const views = await limiter.view(10);
  if (views.length === 0) {
    opts.out('no policies: add them to ratelimit.policies');
    return 0;
  }
  const now = opts.app.get(CLOCK).now();
  for (const v of views) {
    const burst = v.algorithm === 'token-bucket' ? `, burst ${v.capacity}` : '';
    const by = Array.isArray(v.by) ? v.by.join('+') : 'function';
    opts.out(`${v.name}: ${v.limit}/${windowText(v.windowMs)}${burst}, ${v.algorithm}, by ${by}, store ${v.store}, on store error ${v.onStoreError}`);
    if (v.buckets === null) {
      opts.out('  buckets: the store cannot list them');
      continue;
    }
    if (v.buckets.length === 0) opts.out('  buckets: none');
    for (const b of v.buckets) opts.out(`  ${b.subject || '(empty)'}: ${b.remaining} left, full in ${Math.max(0, Math.ceil((b.resetAt - now) / 1000))}s`);
  }
  return 0;
}

async function one(limiter: RateLimiter, name: string, pairs: string[], opts: RatelimitCommandOptions): Promise<number> {
  const subject: Record<string, string> = {};
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at < 1) throw new UsageError(`${pair} is not field=value`);
    subject[pair.slice(0, at)] = pair.slice(at + 1);
  }
  const take = await limiter.peek(name, subject);
  const now = opts.app.get(CLOCK).now();
  opts.out(`${name} ${JSON.stringify(subject)}: ${take.remaining} of ${take.limit} left, full in ${Math.max(0, Math.ceil((take.resetAt - now) / 1000))}s${take.ok ? '' : `, refused for ${Math.ceil(take.retryAfterMs / 1000)}s`}`);
  return 0;
}

/** The command spec. The CLI registers it under its name and boots the app. `run` returns the exit code. */
export const ratelimitCommand = {
  name: 'ratelimit',
  summary: 'Show the rate limit policies, their stores and their current buckets',
  app: 'boot' as const,
  async run(args: string[], opts: RatelimitCommandOptions): Promise<number> {
    try {
      const [sub, name, ...rest] = parseCommandArgs({}, args).positionals;
      if (sub !== 'status') throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${sub}`);
      const limiter = opts.app.get(RATELIMIT);
      return name === undefined ? await all(limiter, opts) : await one(limiter, name, rest, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw ratelimit: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw ratelimit: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default ratelimitCommand;
